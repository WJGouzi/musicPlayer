import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

class CatalogException implements Exception {
  const CatalogException(this.message);

  final String message;
}

Future<Object?> requestCatalogData(
  http.Client client,
  Uri uri,
  String source, {
  Map<String, String> headers = const {},
  Future<void>? cancelled,
  Duration timeout = const Duration(seconds: 8),
}) async {
  final abort = Completer<void>();
  final abortTrigger = cancelled == null
      ? abort.future
      : Future.any<void>([abort.future, cancelled]);
  try {
    final request =
        http.AbortableRequest('GET', uri, abortTrigger: abortTrigger)
          ..headers['accept'] = 'application/json'
          ..followRedirects = false;
    request.headers.addAll(headers);
    final response =
        await Future.any<http.Response>([
          client.send(request).then(http.Response.fromStream),
          if (cancelled != null)
            cancelled.then<http.Response>(
              (_) => throw http.RequestAbortedException(uri),
            ),
        ]).timeout(
          timeout,
          onTimeout: () {
            abort.complete();
            throw CatalogException('连接 $source 超时');
          },
        );
    switch (response.statusCode) {
      case 200:
        final json = jsonDecode(utf8.decode(response.bodyBytes));
        if (json is! Map<String, dynamic>) {
          throw CatalogException('$source 返回的数据无法读取');
        }
        return json['data'];
      case 401 || 403:
        throw CatalogException('$source 拒绝访问，曲目或应用凭证可能已失效');
      case 404 || 410:
        throw CatalogException('$source 曲目已下架或无法播放');
      case 429:
        throw CatalogException('$source 请求过多，请稍后重试');
      default:
        throw CatalogException('$source 暂时不可用');
    }
  } on http.RequestAbortedException {
    rethrow;
  } on http.ClientException {
    throw CatalogException('无法连接 $source，请检查网络');
  } on FormatException {
    throw CatalogException('$source 返回的数据无法读取');
  }
}

String? catalogText(Object? value) =>
    value is String && value.trim().isNotEmpty ? value.trim() : null;

Uri? catalogHttpsUri(Object? value) {
  final text = catalogText(value);
  final uri = text == null ? null : Uri.tryParse(text);
  return uri != null &&
          uri.scheme == 'https' &&
          uri.host.isNotEmpty &&
          uri.userInfo.isEmpty
      ? uri
      : null;
}
