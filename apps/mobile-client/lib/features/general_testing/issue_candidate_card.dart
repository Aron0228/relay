import 'package:url_launcher/url_launcher.dart';
import 'package:flutter/material.dart';
import '../../session_service.dart';
import '../workspace/workspace_api.dart';
import '../execution/run_detail.dart';

class IssueCandidateCard extends StatefulWidget {
  const IssueCandidateCard({
    super.key,
    required this.candidate,
    required this.api,
    required this.sessions,
    required this.workspaceId,
    required this.taskId,
    required this.admin,
    required this.complete,
    required this.onChanged,
  });
  final Map<String, dynamic> candidate;
  final WorkspaceApi api;
  final SessionService sessions;
  final String workspaceId, taskId;
  final bool admin, complete;
  final Future<void> Function() onChanged;
  @override
  State<IssueCandidateCard> createState() => _IssueCandidateCardState();
}

class _IssueCandidateCardState extends State<IssueCandidateCard> {
  late final _title = TextEditingController(
    text: widget.candidate['title'] as String,
  );
  late final _description = TextEditingController(
    text: widget.candidate['description'] as String,
  );
  bool _busy = false;
  String? _error;
  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _decide(bool accept) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.request(
        'PATCH',
        '/workspaces/${widget.workspaceId}/general-tests/${widget.taskId}/candidates/${widget.candidate['id']}',
        {
          'accept': accept,
          'title': _title.text.trim(),
          'description': _description.text.trim(),
        },
      );
      await widget.onChanged();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _run(String id) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            RunDetailPage(sessions: widget.sessions, id: id, liveView: false),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.candidate;
    final details = item['details'] as Map<String, dynamic>;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              item['title'] as String,
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            Text('${item['verificationStatus']} · ${item['decision']}'),
            const SizedBox(height: 16),
            Text(item['description'] as String),
            const SizedBox(height: 16),
            for (final (index, step) in (details['steps'] as List).indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text('${index + 1}. ${step['action']}'),
              ),
            Text('Expected: ${details['expectedBehavior']}'),
            const SizedBox(height: 12),
            Text('Observed: ${details['actualBehavior']}'),
            const SizedBox(height: 16),
            Wrap(
              spacing: 12,
              runSpacing: 8,
              children: [
                OutlinedButton(
                  onPressed: () => _run(item['sourceRunId'] as String),
                  child: const Text('Source run'),
                ),
                if (item['verificationRunId'] != null)
                  OutlinedButton(
                    onPressed: () => _run(item['verificationRunId'] as String),
                    child: const Text('Independent verification'),
                  ),
              ],
            ),
            if (item['githubUrl'] != null) ...[
              const SizedBox(height: 16),
              TextButton(
                onPressed: () => launchUrl(
                  Uri.parse(item['githubUrl'] as String),
                  mode: LaunchMode.externalApplication,
                ),
                child: const Text('View issue on GitHub'),
              ),
            ],
            if (item['decision'] == 'approved') ...[
              const SizedBox(height: 12),
              Text('GitHub publication: ${item['publicationStatus']}'),
            ],
            if (item['publicationError'] != null)
              Text(
                item['publicationError'] as String,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (_error != null)
              Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (widget.admin && item['decision'] == 'pending') ...[
              const SizedBox(height: 24),
              TextField(
                controller: _title,
                decoration: const InputDecoration(labelText: 'Issue title'),
                maxLength: 200,
              ),
              const SizedBox(height: 16),
              TextField(
                controller: _description,
                decoration: const InputDecoration(labelText: 'Description'),
                maxLines: 4,
                maxLength: 12000,
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 12,
                runSpacing: 8,
                children: [
                  FilledButton(
                    onPressed:
                        _busy ||
                            !widget.complete ||
                            item['verificationStatus'] != 'confirmed'
                        ? null
                        : () => _decide(true),
                    child: const Text('Approve and publish to GitHub'),
                  ),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _decide(false),
                    child: const Text('Reject'),
                  ),
                ],
              ),
              if (!widget.complete || item['verificationStatus'] != 'confirmed')
                const Padding(
                  padding: EdgeInsets.only(top: 12),
                  child: Text(
                    'Publication requires a completed test and independent confirmation.',
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
