import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../theme.dart';

class MobileIndexRow extends StatelessWidget {
  const MobileIndexRow({
    super.key,
    required this.title,
    required this.metadata,
    required this.status,
    required this.onTap,
  });

  final String title;
  final String metadata;
  final Widget status;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Column(
    children: [
      InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 12),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      metadata,
                      style: const TextStyle(
                        color: RelayTokens.muted,
                        fontSize: 12,
                      ),
                    ),
                    const SizedBox(height: 6),
                    status,
                  ],
                ),
              ),
              const SizedBox(width: 8),
              const Icon(
                LucideIcons.chevronRight,
                color: RelayTokens.muted,
                size: 16,
              ),
            ],
          ),
        ),
      ),
      const Divider(height: 1, color: RelayTokens.border),
    ],
  );
}
