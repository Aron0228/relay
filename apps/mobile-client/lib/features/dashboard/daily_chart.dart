import 'dart:math';
import 'package:flutter/material.dart';
import '../../theme.dart';

class DashboardDailyChart extends StatelessWidget {
  const DashboardDailyChart({super.key, required this.days});
  final List<Map<String, dynamic>> days;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(20),
    decoration: BoxDecoration(
      border: Border.all(color: RelayTokens.border),
      borderRadius: BorderRadius.circular(12),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text('Daily runs', style: TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        const Text(
          'All runs · Technical failures in red',
          style: TextStyle(color: RelayTokens.muted, fontSize: 12),
        ),
        const SizedBox(height: 16),
        Semantics(
          label:
              'Daily run counts and technical failures. Expand daily values for the exact data.',
          child: SizedBox(
            height: 160,
            width: double.infinity,
            child: CustomPaint(painter: _ChartPainter(days)),
          ),
        ),
        if (days.isNotEmpty)
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                days.first['day'] as String,
                style: const TextStyle(fontSize: 11, color: RelayTokens.muted),
              ),
              Text(
                days.last['day'] as String,
                style: const TextStyle(fontSize: 11, color: RelayTokens.muted),
              ),
            ],
          ),
        ExpansionTile(
          title: const Text('Daily values', style: TextStyle(fontSize: 12)),
          children: [
            for (final day in days)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    Expanded(child: Text(day['day'] as String)),
                    Text(
                      '${day['runs']} runs · ${day['failed']} failures',
                      style: const TextStyle(fontSize: 12),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ],
    ),
  );
}

class _ChartPainter extends CustomPainter {
  _ChartPainter(this.days);
  final List<Map<String, dynamic>> days;
  @override
  void paint(Canvas canvas, Size size) {
    if (days.isEmpty) return;
    final maximum = days.fold<num>(
      1,
      (value, day) => max(value, day['runs'] as num),
    );
    final step = size.width / days.length;
    for (var index = 0; index < days.length; index++) {
      final day = days[index];
      final width = max(1.0, step - 4);
      for (final field in ['runs', 'failed']) {
        final height = (day[field] as num) / maximum * (size.height - 12);
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(
              index * step + 2,
              size.height - height,
              width,
              height,
            ),
            const Radius.circular(2),
          ),
          Paint()
            ..color = field == 'runs'
                ? RelayTokens.primary
                : const Color(0xffe9968a),
        );
      }
    }
  }

  @override
  bool shouldRepaint(_ChartPainter oldDelegate) => oldDelegate.days != days;
}
