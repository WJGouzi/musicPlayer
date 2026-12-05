import 'dart:async';

import 'package:material_ui/material_ui.dart';

typedef DiscoverSlide = ({
  String title,
  String detail,
  IconData icon,
  VoidCallback onOpen,
});

class DiscoverCarousel extends StatefulWidget {
  const DiscoverCarousel({super.key, required this.slides});

  final List<DiscoverSlide> slides;

  @override
  State<DiscoverCarousel> createState() => _DiscoverCarouselState();
}

class _DiscoverCarouselState extends State<DiscoverCarousel> {
  static const _start = 4096;
  final _controller = PageController(initialPage: _start, keepPage: false);
  Timer? _timer;
  int _page = _start;
  bool _hovered = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _schedule();
  }

  void _schedule() {
    _timer?.cancel();
    if (widget.slides.length < 2 ||
        _hovered ||
        MediaQuery.disableAnimationsOf(context) ||
        MediaQuery.accessibleNavigationOf(context)) {
      return;
    }
    _timer = Timer(const Duration(seconds: 7), () {
      if (!_controller.hasClients ||
          ModalRoute.of(context)?.isCurrent == false ||
          _controller.position.isScrollingNotifier.value) {
        _schedule();
        return;
      }
      _goTo(_page + 1);
    });
  }

  void _goTo(int index) {
    if (!_controller.hasClients) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.jumpToPage(index);
    } else {
      unawaited(
        _controller.animateToPage(
          index,
          duration: const Duration(milliseconds: 360),
          curve: Curves.easeInOutCubic,
        ),
      );
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final count = widget.slides.length;
    final textScale = MediaQuery.textScalerOf(context).scale(16) / 16;
    return MouseRegion(
      onEnter: (_) {
        _hovered = true;
        _schedule();
      },
      onExit: (_) {
        _hovered = false;
        _schedule();
      },
      child: SizedBox(
        height: 156 + (textScale - 1).clamp(0, 2) * 62,
        child: Stack(
          fit: StackFit.expand,
          children: [
            PageView.builder(
              key: const ValueKey('discover-carousel'),
              controller: _controller,
              physics: count == 1 ? const NeverScrollableScrollPhysics() : null,
              onPageChanged: (page) {
                setState(() => _page = page);
                _schedule();
                if (page < count) {
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (mounted && _controller.hasClients && _page == page) {
                      _controller.jumpToPage(_start - _start % count + page);
                    }
                  });
                }
              },
              itemBuilder: (context, index) =>
                  _SlideCard(slide: widget.slides[index % count]),
            ),
            if (count > 1)
              Positioned(
                bottom: 0,
                left: 3,
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.start,
                  children: [
                    for (final (index, slide) in widget.slides.indexed)
                      IconButton(
                        tooltip: '显示${slide.title}',
                        onPressed: () {
                          final distance = (index - _page) % count;
                          _goTo(
                            _page +
                                (distance * 2 > count
                                    ? distance - count
                                    : distance),
                          );
                        },
                        isSelected: _page % count == index,
                        visualDensity: VisualDensity.compact,
                        icon: Container(
                          width: 5,
                          height: 5,
                          decoration: const BoxDecoration(
                            color: Color(0xFFC2CAD4),
                            shape: BoxShape.circle,
                          ),
                        ),
                        selectedIcon: Container(
                          width: 17,
                          height: 4,
                          decoration: BoxDecoration(
                            color: const Color(0xFFF4C485),
                            borderRadius: BorderRadius.circular(4),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _SlideCard extends StatelessWidget {
  const _SlideCard({required this.slide});

  final DiscoverSlide slide;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final photo = slide.icon == Icons.headphones_rounded;
    const foreground = Color(0xFFF5F1E9);
    const background = Color(0xFF243549);
    return Material(
      color: photo ? const Color(0xFF101925) : background,
      clipBehavior: Clip.antiAlias,
      borderRadius: BorderRadius.circular(15),
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (photo) ...[
            Image.asset(
              'assets/discover-tide.png',
              fit: BoxFit.cover,
              alignment: Alignment.centerRight,
            ),
            const DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  colors: [
                    Color(0xDF071421),
                    Color(0xA6071421),
                    Color(0x00071421),
                  ],
                  stops: [0.0, 0.49, 0.88],
                ),
              ),
            ),
          ] else
            ExcludeSemantics(
              child: Align(
                alignment: Alignment.centerRight,
                child: Padding(
                  padding: const EdgeInsets.only(right: 22),
                  child: Icon(
                    slide.icon,
                    size: 104,
                    color: const Color(0xFFF4C485).withValues(alpha: 0.34),
                  ),
                ),
              ),
            ),
          Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: slide.onOpen,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(18, 8, 38, 34),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      slide.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.headlineSmall?.copyWith(
                        color: foreground,
                        fontSize: 26,
                      ),
                    ),
                    const SizedBox(height: 7),
                    Text(
                      slide.detail,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodyMedium?.copyWith(
                        color: foreground,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
