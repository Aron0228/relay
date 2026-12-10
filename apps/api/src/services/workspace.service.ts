import {BindingScope, injectable, service} from '@loopback/core';
import {IsolationLevel, repository, Transaction} from '@loopback/repository';
import {HttpErrors} from '@loopback/rest';
import {IAM_ACTION, IAM_RESOURCE_TYPE} from '../authorization/types';
import {IamAuthorizationService} from './iam-authorization.service';
import {normalizeTargetUrl} from '../ai/config';
import {
  environmentTarget,
  normalizeEnvironmentOrigin,
} from '../ai/environment-target';
import {Workspace, WorkspaceRole} from '../models';
import {
  EnvironmentRepository,
  UserRepository,
  WorkspaceInvitationRepository,
  WorkspaceMemberRepository,
  WorkspaceRepository,
} from '../repositories';

export const WORKSPACE_SERVICE_BINDING_KEY = 'services.WorkspaceService';

@injectable({scope: BindingScope.SINGLETON})
export class WorkspaceService {
  constructor(
    @repository(WorkspaceRepository) private workspaces: WorkspaceRepository,
    @repository(WorkspaceMemberRepository)
    private members: WorkspaceMemberRepository,
    @repository(WorkspaceInvitationRepository)
    private invitations: WorkspaceInvitationRepository,
    @repository(EnvironmentRepository)
    private environments: EnvironmentRepository,
    @repository(UserRepository) private users: UserRepository,
    @service(IamAuthorizationService)
    private authorization: IamAuthorizationService,
  ) {}

  async list(userId: string) {
    await this.authorization.assert(userId, IAM_ACTION.WorkspaceList, {
      type: IAM_RESOURCE_TYPE.User,
      id: userId,
    });
    const memberships = await this.members.find({where: {userId}});
    const workspaces = await this.workspaces.find({
      where: {
        id: {inq: memberships.map(item => item.workspaceId)},
        deletedAt: {eq: null as unknown as Date},
      },
      order: ['createdAt ASC'],
    });

    const counts = (await this.members.execute(
      'SELECT m.workspace_id AS "workspaceId", count(*)::int AS count FROM auth.workspace_member m WHERE EXISTS (SELECT 1 FROM auth.workspace_member own WHERE own.workspace_id = m.workspace_id AND own.user_id = $1) GROUP BY m.workspace_id',
      [userId],
    )) as {workspaceId: string; count: number}[];

    return workspaces.map(workspace => ({
      ...workspace.toJSON(),
      isOwner: workspace.createdBy === userId,
      memberCount:
        counts.find(item => item.workspaceId === workspace.id)?.count ?? 0,
      role: memberships.find(item => item.workspaceId === workspace.id)!.role,
    }));
  }

  async requireMember(
    workspaceId: string,
    userId: string,
    admin = false,
    transaction?: Transaction,
  ) {
    return this.authorization.workspace(
      workspaceId,
      userId,
      admin ? IAM_ACTION.WorkspaceManage : IAM_ACTION.WorkspaceRead,
      transaction,
    );
  }

  async create(userId: string, name: string, avatarUrl?: string | null) {
    await this.authorization.assert(userId, IAM_ACTION.WorkspaceCreate, {
      type: IAM_RESOURCE_TYPE.User,
      id: userId,
    });

    const transaction = await this.workspaces.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );

    try {
      const workspace = await this.workspaces.create(
        {name: name.trim(), avatarUrl, createdBy: userId},
        {transaction},
      );

      await this.members.create(
        {workspaceId: workspace.id, userId, role: 'admin'},
        {transaction},
      );
      await transaction.commit();

      return {
        ...workspace.toJSON(),
        id: workspace.id,
        isOwner: true,
        role: 'admin' as const,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  private async locked<T>(
    workspaceId: string,
    action: (transaction: Transaction) => Promise<T>,
  ): Promise<T> {
    const transaction = await this.workspaces.beginTransaction(
      IsolationLevel.READ_COMMITTED,
    );

    try {
      await this.workspaces.execute(
        'SELECT id FROM auth.workspace WHERE id = $1 FOR UPDATE',
        [workspaceId],
        {transaction},
      );
      const result = await action(transaction);

      await transaction.commit();

      return result;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async exportKnowledge(workspaceId: string, userId: string) {
    await this.requireMember(workspaceId, userId);

    const [result] = (await this.workspaces.execute(
      `WITH environments AS (
         SELECT id, name, base_url AS "baseUrl", deleted_at AS "deletedAt"
         FROM auth.environment WHERE workspace_id = $1 AND deleted_at IS NULL
       ), facts AS (
         SELECT f.* FROM knowledge.environment_knowledge f JOIN environments e ON e.id = f.environment_id
         WHERE f.verification_status <> 'retired'
       ), patches AS (
         SELECT p.* FROM knowledge.knowledge_patch p JOIN environments e ON e.id = p.environment_id
         WHERE p.knowledge_id IS NULL OR p.knowledge_id IN (SELECT id FROM facts)
       )
       SELECT jsonb_build_object(
         'workspace', jsonb_build_object('id', w.id, 'name', w.name),
         'exportedAt', now(),
         'environments', COALESCE((SELECT jsonb_agg(e ORDER BY e.name, e.id) FROM environments e), '[]'::jsonb),
         'facts', COALESCE((SELECT jsonb_agg(f ORDER BY f.created_at, f.id) FROM facts f), '[]'::jsonb),
         'patches', COALESCE((SELECT jsonb_agg(p ORDER BY p.created_at, p.id) FROM patches p), '[]'::jsonb),
         'verifications', COALESCE((
           SELECT jsonb_agg(v ORDER BY v.sequence)
           FROM knowledge.knowledge_verification v JOIN patches p ON p.id = v.patch_id
         ), '[]'::jsonb)
       ) AS snapshot
       FROM auth.workspace w WHERE w.id = $1 AND w.deleted_at IS NULL`,
      [workspaceId],
    )) as {snapshot: object}[];

    if (!result) throw new HttpErrors.NotFound('Workspace not found');

    return result.snapshot;
  }

  async clearKnowledge(workspaceId: string, userId: string): Promise<void> {
    await this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.WorkspaceManage,
        transaction,
      );

      // Serialize with the environment locks used by knowledge writers.
      await this.environments.execute(
        'SELECT id FROM auth.environment WHERE workspace_id = $1 ORDER BY id FOR UPDATE',
        [workspaceId],
        {transaction},
      );
      const activeRuns = (await this.workspaces.execute(
        `SELECT id FROM execution.run
         WHERE workspace_id = $1 AND status IN ('queued', 'running') AND agent_input IS NOT NULL
         LIMIT 1`,
        [workspaceId],
        {transaction},
      )) as {id: string}[];
      if (activeRuns.length)
        throw new HttpErrors.Conflict(
          'Finish or cancel active agent runs before clearing workspace knowledge.',
        );

      const environments =
        '(SELECT id FROM auth.environment WHERE workspace_id = $1)';
      const patches =
        `(SELECT id FROM knowledge.knowledge_patch WHERE environment_id IN ${environments})`;
      const facts =
        `(SELECT id FROM knowledge.environment_knowledge WHERE environment_id IN ${environments})`;
      // An applied verification and its patch reference each other.
      for (const statement of [
        `DELETE FROM knowledge.run_patch WHERE patch_id IN ${patches}`,
        `DELETE FROM knowledge.run_knowledge WHERE knowledge_id IN ${facts}`,
        `UPDATE knowledge.knowledge_patch SET applied_verification_id = NULL
         WHERE environment_id IN ${environments} AND applied_verification_id IS NOT NULL`,
        `DELETE FROM knowledge.knowledge_verification WHERE patch_id IN ${patches}`,
        `DELETE FROM knowledge.knowledge_patch WHERE environment_id IN ${environments}`,
        `DELETE FROM knowledge.environment_knowledge WHERE environment_id IN ${environments}`,
      ]) {
        await this.workspaces.execute(statement, [workspaceId], {transaction});
      }
    });
  }

  async update(
    workspaceId: string,
    userId: string,
    data: Pick<Partial<Workspace>, 'name' | 'avatarUrl'>,
  ) {
    return this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.WorkspaceUpdate,
        transaction,
      );
      await this.workspaces.updateById(
        workspaceId,
        {
          ...data,
          ...(data.name ? {name: data.name.trim()} : {}),
          updatedAt: new Date(),
        },
        {transaction},
      );

      return this.requireMember(workspaceId, userId, false, transaction);
    });
  }

  async avatarUrl(workspaceId: string) {
    return (await this.workspaces.findById(workspaceId)).avatarUrl;
  }

  async replaceAvatar(
    workspaceId: string,
    userId: string,
    avatarUrl: string | null,
  ) {
    return this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.WorkspaceUpdate,
        transaction,
      );
      const workspace = await this.workspaces.findById(workspaceId, undefined, {
        transaction,
      });
      const previousUrl = workspace.avatarUrl;

      await this.workspaces.updateById(
        workspaceId,
        {avatarUrl, updatedAt: new Date()},
        {transaction},
      );

      return previousUrl;
    });
  }

  async remove(workspaceId: string, userId: string) {
    await this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.WorkspaceDelete,
        transaction,
      );
      await this.workspaces.updateById(
        workspaceId,
        {deletedAt: new Date(), updatedAt: new Date()},
        {transaction},
      );
      await this.invitations.deleteAll({workspaceId}, {transaction});
    });
  }

  async listMembers(workspaceId: string, userId: string) {
    const workspace = await this.requireMember(workspaceId, userId);
    const members = await this.members.find({
      where: {workspaceId},
      order: ['joinedAt ASC'],
    });
    const users = await this.users.find({
      where: {id: {inq: members.map(member => member.userId)}},
      fields: {id: true, username: true, avatarUrl: true},
    });
    const profiles = new Map(users.map(user => [user.id, user]));

    return members.map(member => ({
      ...member.toJSON(),
      userId: member.userId,
      isOwner: member.userId === workspace.createdBy,
      username: profiles.get(member.userId)?.username,
      avatarUrl: profiles.get(member.userId)?.avatarUrl ?? null,
    }));
  }

  async changeMember(
    workspaceId: string,
    actorId: string,
    userId: string,
    role?: WorkspaceRole,
  ) {
    await this.locked(workspaceId, async transaction => {
      const workspace = await this.authorization.workspace(
        workspaceId,
        actorId,
        role !== undefined || actorId !== userId
          ? IAM_ACTION.MembersManage
          : IAM_ACTION.WorkspaceRead,
        transaction,
      );
      const member = await this.members.findOne(
        {where: {workspaceId, userId}},
        {transaction},
      );

      if (!member) throw new HttpErrors.NotFound('Member not found');

      if (userId === workspace.createdBy) {
        throw new HttpErrors.Conflict(
          'The workspace owner cannot leave, be removed or change roles',
        );
      }

      if (member.role === 'admin' && role !== 'admin') {
        const {count} = await this.members.count(
          {workspaceId, role: 'admin'},
          {transaction},
        );

        if (count === 1)
          throw new HttpErrors.Conflict(
            'The last admin cannot leave, be removed or demoted',
          );
      }

      if (role) await this.members.updateById(member.id, {role}, {transaction});
      else await this.members.deleteById(member.id, {transaction});
    });
  }

  async listInvitations(userId: string) {
    await this.authorization.assert(userId, IAM_ACTION.InvitationList, {
      type: IAM_RESOURCE_TYPE.User,
      id: userId,
    });
    const user = await this.users.findById(userId);
    const invitations = await this.invitations.find({
      where: {email: {inq: user.verifiedEmails ?? []}},
      order: ['createdAt DESC'],
    });
    const workspaces = await this.workspaces.find({
      where: {
        id: {inq: invitations.map(item => item.workspaceId)},
        deletedAt: {eq: null as unknown as Date},
      },
    });

    return invitations
      .filter(item =>
        workspaces.some(workspace => workspace.id === item.workspaceId),
      )
      .map(item => ({
        ...item.toJSON(),
        workspaceName: workspaces.find(
          workspace => workspace.id === item.workspaceId,
        )!.name,
      }));
  }

  async workspaceInvitations(workspaceId: string, userId: string) {
    await this.authorization.workspace(
      workspaceId,
      userId,
      IAM_ACTION.InvitationsManage,
    );

    return this.invitations.find({
      where: {workspaceId},
      order: ['createdAt DESC'],
    });
  }

  async invite(workspaceId: string, userId: string, email: string) {
    return this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.InvitationsManage,
        transaction,
      );
      const normalized = email.trim().toLowerCase();
      const existing = await this.invitations.findOne(
        {where: {workspaceId, email: normalized}},
        {transaction},
      );

      if (existing) return existing;

      return this.invitations.create(
        {workspaceId, email: normalized, invitedBy: userId},
        {transaction},
      );
    });
  }

  async respond(invitationId: string, userId: string, accept: boolean) {
    const invitation = await this.invitations.findOne({
      where: {id: invitationId},
    });

    if (!invitation) throw new HttpErrors.NotFound('Invitation not found');

    await this.locked(invitation.workspaceId, async transaction => {
      await this.authorization.invitation(
        invitationId,
        userId,
        IAM_ACTION.InvitationRespond,
        transaction,
      );
      const current = await this.invitations.findById(invitationId, undefined, {
        transaction,
      });

      if (accept) {
        const member = await this.members.findOne(
          {where: {workspaceId: current.workspaceId, userId}},
          {transaction},
        );

        if (!member)
          await this.members.create(
            {workspaceId: current.workspaceId, userId, role: 'member'},
            {transaction},
          );
      }

      await this.invitations.deleteById(invitationId, {transaction});
    });
  }

  async revoke(workspaceId: string, userId: string, invitationId: string) {
    await this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.InvitationsManage,
        transaction,
      );
      await this.invitations.deleteAll(
        {id: invitationId, workspaceId},
        {transaction},
      );
    });
  }

  async listEnvironments(workspaceId: string, userId: string) {
    await this.requireMember(workspaceId, userId);

    const environments = await this.environments.find({
      where: {workspaceId, deletedAt: {eq: null as unknown as Date}},
      order: ['createdAt ASC'],
    });
    const repositories = (await this.environments.execute(
      'SELECT id, full_name AS "fullName", default_environment_id AS "defaultEnvironmentId" FROM github.repository WHERE workspace_id = $1 AND disconnected_at IS NULL',
      [workspaceId],
    )) as {id: string; fullName: string; defaultEnvironmentId: string | null}[];

    return environments.map(environment => ({
      ...environment.toJSON(),
      repositoryName:
        repositories.find(item => item.id === environment.repositoryId)
          ?.fullName ?? null,
      isDefault: repositories.some(
        item => item.defaultEnvironmentId === environment.id,
      ),
    }));
  }

  async environment(
    workspaceId: string,
    userId: string,
    id: string,
    transaction?: Transaction,
  ) {
    await this.requireMember(workspaceId, userId, false, transaction);
    const environment = await this.environments.findOne(
      {where: {id, workspaceId, deletedAt: {eq: null as unknown as Date}}},
      {transaction},
    );

    if (!environment) throw new HttpErrors.NotFound('Environment not found');

    try {
      return {
        ...environment.toJSON(),
        id: environment.id,
        name: environment.name,
        repositoryId: environment.repositoryId,
        baseUrl: environmentTarget(environment),
      };
    } catch {
      throw new HttpErrors.UnprocessableEntity(
        'This environment needs a concrete base URL before a test can start',
      );
    }
  }

  async saveEnvironment(
    workspaceId: string,
    userId: string,
    data: {
      name: string;
      baseUrl?: string | null;
      repositoryId?: string | null;
      allowedOrigins?: string[];
    },
    id?: string,
  ) {
    let baseUrl: string | null = null;
    let origins: string[] | undefined;

    try {
      if (data.baseUrl) baseUrl = normalizeTargetUrl(data.baseUrl);
      if (data.allowedOrigins)
        origins = [
          ...new Set(data.allowedOrigins.map(normalizeEnvironmentOrigin)),
        ];
    } catch (error) {
      throw new HttpErrors.BadRequest(
        `Invalid environment URL configuration: ${(error as Error).message}`,
      );
    }

    return this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.EnvironmentsManage,
        transaction,
      );
      const options = {transaction};
      const existing = id
        ? await this.environments.findOne(
            {
              where: {
                id,
                workspaceId,
                deletedAt: {eq: null as unknown as Date},
              },
            },
            options,
          )
        : null;
      if (id && !existing)
        throw new HttpErrors.NotFound('Environment not found');
      const repositoryId =
        data.repositoryId === undefined
          ? existing?.repositoryId
          : data.repositoryId;
      const allowed = origins ?? existing?.allowedOrigins ?? [];

      if (!baseUrl && !allowed.length)
        throw new HttpErrors.BadRequest(
          'Provide a base URL or at least one allowed origin',
        );
      if (repositoryId) {
        const linked = (await this.environments.execute(
          `SELECT id FROM github.repository WHERE id = $1 AND workspace_id = $2 AND disconnected_at IS NULL`,
          [repositoryId, workspaceId],
          options,
        )) as {id: string}[];
        if (!linked.length)
          throw new HttpErrors.NotFound('Repository not found');
      }
      if (id) {
        const defaults = (await this.environments.execute(
          'SELECT id FROM github.repository WHERE default_environment_id = $1',
          [id],
          options,
        )) as {id: string}[];
        if (defaults.length && (!baseUrl || repositoryId !== defaults[0].id))
          throw new HttpErrors.Conflict(
            'Choose another default environment before removing its base URL or changing its repository',
          );
        if (existing?.repositoryId && repositoryId !== existing.repositoryId) {
          const history = (await this.environments.execute(
            'SELECT id FROM execution.task WHERE environment_id = $1 LIMIT 1',
            [id],
            options,
          )) as {id: string}[];
          if (history.length)
            throw new HttpErrors.Conflict(
              'An environment with task history cannot move to another repository',
            );
        }
      }
      const values = {
        name: data.name.trim(),
        baseUrl,
        repositoryId: repositoryId ?? (null as unknown as string),
        allowedOrigins: allowed,
      };

      if (id) {
        const {count} = await this.environments.updateAll(
          values,
          {id, workspaceId, deletedAt: {eq: null as unknown as Date}},
          {transaction},
        );

        if (!count) throw new HttpErrors.NotFound('Environment not found');

        return this.environments.findById(id, undefined, {transaction});
      }

      return this.environments.create({...values, workspaceId}, {transaction});
    });
  }

  async removeEnvironment(workspaceId: string, userId: string, id: string) {
    await this.locked(workspaceId, async transaction => {
      await this.authorization.workspace(
        workspaceId,
        userId,
        IAM_ACTION.EnvironmentsManage,
        transaction,
      );
      const defaults = (await this.environments.execute(
        'SELECT id FROM github.repository WHERE workspace_id = $1 AND default_environment_id = $2 AND disconnected_at IS NULL',
        [workspaceId, id],
        {transaction},
      )) as {id: string}[];

      if (defaults.length)
        throw new HttpErrors.Conflict(
          'Choose another default test environment before deleting this environment',
        );

      const {count} = await this.environments.updateAll(
        {deletedAt: new Date()},
        {id, workspaceId, deletedAt: {eq: null as unknown as Date}},
        {transaction},
      );

      if (!count) throw new HttpErrors.NotFound('Environment not found');
    });
  }
}
