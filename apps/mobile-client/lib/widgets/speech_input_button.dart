import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:speech_to_text/speech_to_text.dart';
import '../theme.dart';

class SpeechInputButton extends StatefulWidget {
  const SpeechInputButton({
    super.key,
    required this.controller,
    required this.onActive,
    required this.onChanged,
  });

  final TextEditingController controller;
  final ValueChanged<bool> onActive;
  final VoidCallback onChanged;

  @override
  State<SpeechInputButton> createState() => _SpeechInputButtonState();
}

class _SpeechInputButtonState extends State<SpeechInputButton> {
  final _speech = SpeechToText();
  bool _active = false;
  bool _starting = false;
  String _lastTranscript = '';

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_draftChanged);
  }

  void _draftChanged() {
    if (_active && widget.controller.text != _lastTranscript) {
      _speech.cancel();
      _setActive(false);
    }
  }

  void _setActive(bool value) {
    if (!mounted) return;

    setState(() => _active = value);
    widget.onActive(value);
  }

  void _error(String message) {
    if (!mounted) return;

    _setActive(false);
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _toggle() async {
    if (_active) {
      await _speech.stop();
      return;
    }
    if (_starting) return;

    setState(() => _starting = true);
    try {
      final available = await _speech.initialize(
        options: [SpeechToText.androidNoBluetooth],
        onStatus: (status) {
          if (status == 'done' || status == 'notListening') _setActive(false);
        },
        onError: (error) => _error(
          error.errorMsg.contains('permission') ||
                  error.errorMsg.contains('not_allowed')
              ? 'Allow microphone and speech access in Settings to dictate.'
              : 'Dictation stopped. Please try again.',
        ),
      );
      if (!mounted) return;
      if (!available) {
        _error(
          'Speech recognition is unavailable. Check microphone and speech permissions.',
        );
        return;
      }

      final prefix = widget.controller.text.trimRight();
      _lastTranscript = widget.controller.text;
      _setActive(true);
      await _speech.listen(
        listenOptions: SpeechListenOptions(
          listenMode: ListenMode.dictation,
          partialResults: true,
          cancelOnError: true,
        ),
        onResult: (result) {
          if (!mounted) return;

          final text = [
            prefix,
            result.recognizedWords,
          ].where((part) => part.isNotEmpty).join(' ');
          final bounded = text.length > 4000 ? text.substring(0, 4000) : text;
          _lastTranscript = bounded;
          widget.controller.value = TextEditingValue(
            text: bounded,
            selection: TextSelection.collapsed(offset: bounded.length),
          );
          widget.onChanged();
        },
      );
    } catch (_) {
      _error('Dictation could not start. Please try again.');
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_draftChanged);
    _speech.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IconButton(
    tooltip: _active ? 'Stop dictation' : 'Dictate message',
    isSelected: _active,
    color: _active ? RelayTokens.primary : RelayTokens.muted,
    onPressed: _starting ? null : _toggle,
    icon: Icon(_active ? LucideIcons.square : LucideIcons.mic, size: 18),
  );
}
