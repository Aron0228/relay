import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:video_player/video_player.dart';
import '../../theme.dart';
import 'execution_api.dart';

class RunMedia extends StatefulWidget {
  const RunMedia({
    super.key,
    required this.api,
    required this.run,
    this.visible = true,
    this.embedded = false,
    this.compactEmpty = false,
  });
  final ExecutionApi api;
  final TestRun run;
  final bool visible;
  final bool embedded;
  final bool compactEmpty;

  @override
  State<RunMedia> createState() => _RunMediaState();
}

class _RunMediaState extends State<RunMedia> {
  http.Client? _live;
  VideoPlayerController? _video;
  final _liveFrame = ValueNotifier<Uint8List?>(null);
  Uint8List? _frame;
  String? _error;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void didUpdateWidget(covariant RunMedia oldWidget) {
    super.didUpdateWidget(oldWidget);

    if (!widget.visible && oldWidget.visible) _video?.pause();

    if (oldWidget.run.status != widget.run.status ||
        oldWidget.run.id != widget.run.id ||
        oldWidget.run.hasVideo != widget.run.hasVideo) {
      _start();
    }
  }

  Future<void> _start() async {
    final revision = ++_revision;
    _live?.close();
    final previous = _video;
    _video = null;
    _frame = null;
    if (_liveFrame.value != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && revision == _revision && _frame == null) {
          _liveFrame.value = null;
        }
      });
    }
    _error = null;

    if (previous != null) await previous.dispose();
    if (!mounted || revision != _revision) return;

    if (widget.run.status == 'running') {
      final client = http.Client();
      _live = client;

      try {
        final request = http.Request(
          'GET',
          widget.api.url('/${widget.run.id}/media/stream'),
        );
        request.headers.addAll(widget.api.sessions.authorizationHeaders);
        final response = await client.send(request);

        if (response.statusCode != 200) throw Exception('Preview unavailable');

        var buffer = <int>[];

        await for (final chunk in response.stream) {
          if (!mounted || revision != _revision) break;

          buffer.addAll(chunk);
          var start = _marker(buffer, 0xff, 0xd8);
          var end = start < 0 ? -1 : _marker(buffer, 0xff, 0xd9, start + 2);

          while (start >= 0 && end >= 0) {
            final frame = Uint8List.fromList(buffer.sublist(start, end + 2));
            buffer = buffer.sublist(end + 2);
            setState(() => _frame = frame);
            _liveFrame.value = frame;
            start = _marker(buffer, 0xff, 0xd8);
            end = start < 0 ? -1 : _marker(buffer, 0xff, 0xd9, start + 2);
          }

          if (buffer.length > 4 * 1024 * 1024) {
            throw Exception('Preview frame too large');
          }
        }
        if (mounted && revision == _revision) {
          setState(
            () => _error = _frame == null
                ? 'Live preview unavailable'
                : 'Live preview disconnected',
          );
        }
      } catch (_) {
        if (mounted && revision == _revision) {
          setState(() => _error = 'Live preview unavailable');
        }
      }
    } else if (widget.run.hasVideo) {
      final controller = VideoPlayerController.networkUrl(
        widget.api.url('/${widget.run.id}/media/video'),
        httpHeaders: widget.api.sessions.authorizationHeaders,
      );
      _video = controller;
      controller.addListener(() {
        if (mounted &&
            revision == _revision &&
            controller.value.hasError &&
            _error == null) {
          setState(() => _error = 'Could not play the recording.');
        }
      });

      try {
        await controller.initialize();

        if (mounted && revision == _revision) setState(() {});
      } catch (_) {
        if (mounted && revision == _revision) {
          setState(() => _error = 'Could not load the recording.');
        }
      }
    }
  }

  int _marker(List<int> data, int first, int second, [int offset = 0]) {
    for (var i = offset; i < data.length - 1; i++) {
      if (data[i] == first && data[i + 1] == second) return i;
    }

    return -1;
  }

  @override
  void dispose() {
    _revision++;
    _live?.close();
    _video?.dispose();
    _liveFrame.dispose();
    super.dispose();
  }

  void _fullscreen(VideoPlayerController controller) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (context) => Scaffold(
          backgroundColor: Colors.black,
          appBar: AppBar(title: const Text('Session recording')),
          body: SafeArea(
            child: Center(
              child: AspectRatio(
                aspectRatio: controller.value.aspectRatio,
                child: _Recording(controller: controller),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _fullscreenLive() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (context) => Scaffold(
          backgroundColor: Colors.black,
          appBar: AppBar(
            title: const Text('Browser session'),
            backgroundColor: RelayTokens.background,
            surfaceTintColor: Colors.transparent,
            scrolledUnderElevation: 0,
          ),
          body: SafeArea(
            child: Center(
              child: ValueListenableBuilder<Uint8List?>(
                valueListenable: _liveFrame,
                builder: (context, frame, _) => frame == null
                    ? const Text('The live browser view has ended.')
                    : SizedBox.expand(
                        child: Image.memory(
                          frame,
                          gaplessPlayback: true,
                          fit: BoxFit.contain,
                        ),
                      ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _retry() {
    setState(() {
      _error = null;
    });
    unawaited(_start());
  }

  @override
  Widget build(BuildContext context) {
    final controller = _video;
    final message =
        _error ??
        switch (widget.run.status) {
          'queued' => 'Waiting for a worker',
          'running' => 'Connecting to browser…',
          _ =>
            widget.run.hasVideo
                ? 'Loading recording…'
                : 'No recording available',
        };
    final loading =
        _error == null &&
        (widget.run.status == 'running' || widget.run.hasVideo);
    if (widget.compactEmpty && !widget.run.active && !widget.run.hasVideo) {
      return Padding(
        padding: const EdgeInsets.all(14),
        child: Text(message, style: const TextStyle(color: RelayTokens.muted)),
      );
    }
    final placeholder = Center(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(LucideIcons.monitor, color: RelayTokens.muted),
            const SizedBox(height: 8),
            Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: RelayTokens.muted, fontSize: 12),
            ),
            if (_error != null)
              TextButton(onPressed: _retry, child: const Text('Retry')),
          ],
        ),
      ),
    );
    final media = ColoredBox(
      color: Colors.black,
      child:
          _error == null && controller != null && controller.value.isInitialized
          ? AspectRatio(
              aspectRatio: controller.value.aspectRatio,
              child: _Recording(
                controller: controller,
                onFullscreen: () => _fullscreen(controller),
              ),
            )
          : _frame != null && _error == null
          ? AspectRatio(
              aspectRatio: 16 / 9,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Image.memory(
                    _frame!,
                    gaplessPlayback: true,
                    fit: BoxFit.contain,
                    errorBuilder: (_, _, _) => const Center(
                      child: Text('Could not decode the live preview.'),
                    ),
                  ),
                  if (widget.embedded) ...[
                    Positioned(
                      top: 8,
                      left: 8,
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: RelayTokens.selected,
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: const Padding(
                          padding: EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 3,
                          ),
                          child: Text(
                            'Live',
                            style: TextStyle(
                              color: RelayTokens.primaryHover,
                              fontSize: 12,
                            ),
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      top: 4,
                      right: 4,
                      child: IconButton(
                        tooltip: 'Fullscreen browser session',
                        style: IconButton.styleFrom(
                          backgroundColor: RelayTokens.content,
                          foregroundColor: RelayTokens.text,
                        ),
                        onPressed: _fullscreenLive,
                        icon: const Icon(LucideIcons.maximize, size: 18),
                      ),
                    ),
                  ],
                ],
              ),
            )
          : loading
          ? AspectRatio(aspectRatio: 16 / 9, child: placeholder)
          : SizedBox(height: 132, child: placeholder),
    );
    return widget.embedded
        ? media
        : ClipRRect(borderRadius: BorderRadius.circular(12), child: media);
  }
}

class _Recording extends StatelessWidget {
  const _Recording({required this.controller, this.onFullscreen});
  final VideoPlayerController controller;
  final VoidCallback? onFullscreen;

  @override
  Widget build(BuildContext context) => Stack(
    alignment: Alignment.bottomCenter,
    children: [
      Positioned.fill(child: VideoPlayer(controller)),
      ColoredBox(
        color: Colors.black87,
        child: Row(
          children: [
            ValueListenableBuilder(
              valueListenable: controller,
              builder: (context, value, _) => IconButton(
                tooltip: value.isPlaying ? 'Pause recording' : 'Play recording',
                onPressed: value.isPlaying ? controller.pause : controller.play,
                icon: Icon(
                  value.isPlaying ? LucideIcons.pause : LucideIcons.play,
                ),
              ),
            ),
            Expanded(
              child: VideoProgressIndicator(
                controller,
                allowScrubbing: true,
                padding: const EdgeInsets.symmetric(vertical: 16),
              ),
            ),
            if (onFullscreen != null)
              IconButton(
                tooltip: 'Fullscreen recording',
                onPressed: onFullscreen,
                icon: const Icon(LucideIcons.maximize),
              )
            else
              const SizedBox(width: 12),
          ],
        ),
      ),
    ],
  );
}
