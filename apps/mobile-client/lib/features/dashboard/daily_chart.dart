import 'dart:math';
import 'package:flutter/material.dart';
import '../../theme.dart';

class DashboardDailyChart extends StatelessWidget {
  const DashboardDailyChart({
    super.key,
    required this.days,
    required this.empty,
    required this.onChangePeriod,
  });
  final List<Map<String, dynamic>> days;
  final bool empty;
  final VoidCallback onChangePeriod;

  String _date(BuildContext context, Map<String, dynamic> day) {
    final date = DateTime.tryParse("${day['day']}T00:00:00Z");
    return date == null
        ? '${day['day']}'
        : MaterialLocalizations.of(context).formatShortMonthDay(date);
  }

  String _count(BuildContext context, Map<String, dynamic> day, String field) {
    final count = day[field] as num?;
    return count == null
        ? 'Unavailable'
        : MaterialLocalizations.of(context).formatDecimal(count.toInt());
  }

  Widget _dailyValues(BuildContext context, Map<String, dynamic> day) => Wrap(
    spacing: 12,
    runSpacing: 4,
    children: [
      Text('${_date(context, day)} · UTC'),
      Text('${_count(context, day, 'runs')} runs'),
      Text('${_count(context, day, 'failed')} technical failures'),
    ],
  );

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      const Divider(height: 1, color: RelayTokens.border),
      const SizedBox(height: 12),
      Semantics(
        header: true,
        child: Text(
          'Run activity',
          style: Theme.of(context).textTheme.titleMedium,
        ),
      ),
      const SizedBox(height: 8),
      if (empty) ...[
        const Text(
          'No runs in this period. Today’s runs appear after the next daily update.',
        ),
        TextButton(
          onPressed: onChangePeriod,
          child: const Text('Change period'),
        ),
      ] else if (days.isEmpty)
        const Text('Daily values are unavailable.')
      else if (days.length == 1)
        _dailyValues(context, days.single)
      else ...[
        const Wrap(
          spacing: 14,
          runSpacing: 6,
          children: [
            _LegendItem(color: RelayTokens.primary, label: 'Runs'),
            _LegendItem(color: RelayTokens.error, label: 'Technical failures'),
          ],
        ),
        const SizedBox(height: 12),
        Semantics(
          label:
              'Daily runs with technical failures included in the total. Expand daily values for exact counts.',
          child: SizedBox(
            height: 112,
            width: double.infinity,
            child: CustomPaint(painter: _ChartPainter(days)),
          ),
        ),
        const SizedBox(height: 4),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            for (final day in [days.first, days.last])
              Flexible(
                child: Text(
                  _date(context, day),
                  style: const TextStyle(
                    fontSize: 12,
                    color: RelayTokens.muted,
                  ),
                ),
              ),
          ],
        ),
        ExpansionTile(
          dense: true,
          tilePadding: EdgeInsets.zero,
          expandedCrossAxisAlignment: CrossAxisAlignment.start,
          title: const Text('View daily values'),
          children: [
            for (final day in days)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: _dailyValues(context, day),
              ),
          ],
        ),
      ],
    ],
  );
}

class _LegendItem extends StatelessWidget {
  const _LegendItem({required this.color, required this.label});
  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      SizedBox(width: 8, height: 8, child: ColoredBox(color: color)),
      const SizedBox(width: 6),
      Flexible(
        child: Text(
          label,
          style: const TextStyle(color: RelayTokens.muted, fontSize: 12),
        ),
      ),
    ],
  );
}

class _ChartPainter extends CustomPainter {
  _ChartPainter(this.days);
  final List<Map<String, dynamic>> days;
  @override
  void paint(Canvas canvas, Size size) {
    if (days.isEmpty) return;
    final grid = Paint()..color = RelayTokens.border;
    for (final fraction in [0.0, 0.5, 1.0]) {
      final y = (size.height - 1) * fraction;
      canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
    }
    final maximum = days.fold<num>(
      1,
      (value, day) => max(value, day['runs'] as num),
    );
    final step = size.width / days.length;
    for (var index = 0; index < days.length; index++) {
      final day = days[index];
      final width = min(24.0, step * 0.72);
      for (final field in ['runs', 'failed']) {
        final height = (day[field] as num) / maximum * (size.height - 12);
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(
              (index + 0.5) * step - width / 2,
              size.height - height,
              width,
              height,
            ),
            const Radius.circular(2),
          ),
          Paint()
            ..color = field == 'runs' ? RelayTokens.primary : RelayTokens.error,
        );
      }
    }
  }

  @override
  bool shouldRepaint(_ChartPainter oldDelegate) => oldDelegate.days != days;
}
