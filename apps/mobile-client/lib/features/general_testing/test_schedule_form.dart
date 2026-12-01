import 'package:flutter/material.dart';
import '../../widgets/app_dropdown.dart';
import '../workspace/workspace_api.dart';

class TestScheduleForm extends StatefulWidget {
  const TestScheduleForm({
    super.key,
    required this.api,
    required this.workspaceId,
    required this.environments,
    required this.onSaved,
    this.schedule,
  });
  final WorkspaceApi api;
  final String workspaceId;
  final List<Map<String, dynamic>> environments;
  final Map<String, dynamic>? schedule;
  final VoidCallback onSaved;
  @override
  State<TestScheduleForm> createState() => _TestScheduleFormState();
}

class _TestScheduleFormState extends State<TestScheduleForm> {
  final _form = GlobalKey<FormState>();
  late final _name = TextEditingController(
    text: widget.schedule?['name'] as String? ?? '',
  );
  late final _cron = TextEditingController(
    text: widget.schedule?['cron'] as String? ?? '0 2 * * *',
  );
  late final _timezone = TextEditingController(
    text: widget.schedule?['timezone'] as String? ?? 'UTC',
  );
  late final _instructions = TextEditingController(
    text: widget.schedule?['instructions'] as String? ?? '',
  );
  late String? _environment = widget.schedule?['environmentId'] as String?;
  late bool _enabled = widget.schedule?['enabled'] as bool? ?? true;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final controller in [_name, _cron, _timezone, _instructions]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final id = widget.schedule?['id'];
      await widget.api.request(
        id == null ? 'POST' : 'PATCH',
        '/workspaces/${widget.workspaceId}/test-schedules${id == null ? '' : '/$id'}',
        {
          'name': _name.text.trim(),
          'environmentId': _environment,
          'cron': _cron.text.trim(),
          'timezone': _timezone.text.trim(),
          'instructions': _instructions.text.trim(),
          'enabled': _enabled,
        },
      );
      if (mounted) widget.onSaved();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Form(
    key: _form,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
        TextFormField(
          controller: _name,
          decoration: const InputDecoration(labelText: 'Name'),
          maxLength: 100,
          validator: _required,
        ),
        const SizedBox(height: 16),
        AppDropdown<String>(
          initialValue: _environment,
          decoration: const InputDecoration(labelText: 'Environment'),
          items: widget.environments
              .map(
                (item) => DropdownMenuItem(
                  value: item['id'] as String,
                  child: Text(item['name'] as String),
                ),
              )
              .toList(),
          onChanged: (value) => setState(() => _environment = value),
          validator: _required,
        ),
        const SizedBox(height: 20),
        TextFormField(
          controller: _cron,
          decoration: const InputDecoration(
            labelText: 'Cron expression',
            helperText:
                'Minute, hour, day, month, weekday. Daily at 02:00: 0 2 * * *',
          ),
          validator: _required,
        ),
        const SizedBox(height: 20),
        TextFormField(
          controller: _timezone,
          decoration: const InputDecoration(
            labelText: 'Timezone',
            helperText: 'IANA timezone, e.g. Europe/Budapest or UTC',
          ),
          validator: _required,
        ),
        const SizedBox(height: 20),
        TextFormField(
          controller: _instructions,
          decoration: const InputDecoration(labelText: 'Test instructions'),
          maxLines: 5,
          maxLength: 4000,
          validator: _required,
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Enabled'),
          value: _enabled,
          onChanged: _busy ? null : (value) => setState(() => _enabled = value),
        ),
        const Text(
          'Choose a quiet time. Tests share the workspace worker capacity. A concrete environment URL and a connected repository are required.',
        ),
        const SizedBox(height: 24),
        FilledButton(
          onPressed: _busy ? null : _save,
          child: const Text('Save schedule'),
        ),
      ],
    ),
  );
  String? _required(String? value) =>
      value == null || value.trim().isEmpty ? 'Required' : null;
}
