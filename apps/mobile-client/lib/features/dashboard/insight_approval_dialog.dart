import 'package:flutter/material.dart';
import '../../widgets/app_layout.dart';

class InsightApprovalDialog extends StatefulWidget {
  const InsightApprovalDialog({super.key, required this.insight});

  final Map<String, dynamic> insight;

  @override
  State<InsightApprovalDialog> createState() => _InsightApprovalDialogState();
}

class _InsightApprovalDialogState extends State<InsightApprovalDialog> {
  late final _title = TextEditingController(
    text:
        widget.insight['issueTitle'] as String? ??
        'Recurring issue observed during automated tests',
  );
  late final _description = TextEditingController(
    text:
        widget.insight['issueBody'] as String? ??
        widget.insight['answer']['answer'] as String,
  );

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final retry = widget.insight['publicationStatus'] == 'failed';

    return AlertDialog(
      title: const Text('Review GitHub issue'),
      content: SizedBox(
        width: 560,
        child: SingleChildScrollView(
          child: AppStack(
            children: [
              const Text(
                'Review the claim and its uncertainties. The saved analysis and evidence links are included automatically.',
              ),
              TextField(
                controller: _title,
                readOnly: retry,
                maxLength: 200,
                decoration: const InputDecoration(labelText: 'Title'),
              ),
              TextField(
                controller: _description,
                readOnly: retry,
                minLines: 5,
                maxLines: 10,
                maxLength: 12000,
                decoration: const InputDecoration(labelText: 'Description'),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
        FilledButton(
          onPressed: () {
            if (_title.text.trim().isEmpty ||
                _description.text.trim().isEmpty) {
              return;
            }

            Navigator.pop(context, (
              title: _title.text.trim(),
              description: _description.text.trim(),
            ));
          },
          child: const Text('Approve and publish'),
        ),
      ],
    );
  }
}
