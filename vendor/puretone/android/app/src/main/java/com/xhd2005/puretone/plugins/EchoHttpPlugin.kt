package com.xhd2005.puretone.plugins

import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.net.SocketException
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

@CapacitorPlugin(name = "EchoHttp")
class EchoHttpPlugin : Plugin() {

    private val baseClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(4, 25, TimeUnit.SECONDS))
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .callTimeout(18, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val activeCalls = ConcurrentHashMap<String, Call>()

    @PluginMethod
    fun request(call: PluginCall) {
        val url = call.getString("url")?.trim()
        if (url.isNullOrEmpty()) {
            call.reject("Missing url")
            return
        }
        if (!isAllowedHttpUrl(url)) {
            call.reject("Unsupported URL scheme; only http/https are permitted")
            return
        }
        val method = (call.getString("method") ?: "GET").uppercase()
        val requestId = call.getString("requestId")
        val headersObj = call.getObject("headers")
        val bodyStr = call.getString("body")
        val bodyEncoding = call.getString("bodyEncoding") ?: "utf8"
        val responseType = call.getString("responseType") ?: "text"
        val connectTimeoutMs = (call.getInt("connectTimeoutMs") ?: 12000).coerceIn(1000, 60000)
        val readTimeoutMs = (call.getInt("readTimeoutMs") ?: 15000).coerceIn(1000, 120000)
        val defaultCallTimeoutMs = maxOf(readTimeoutMs + 3000, 18000)
        val callTimeoutMs = (call.getInt("callTimeoutMs") ?: defaultCallTimeoutMs).coerceIn(3000, 60000)
        val followRedirects = call.getBoolean("followRedirects", true) ?: true

        val client = baseClient.newBuilder()
            .connectTimeout(connectTimeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(readTimeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .callTimeout(callTimeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .followRedirects(followRedirects)
            .followSslRedirects(followRedirects)
            .build()

        val reqBuilder = try {
            Request.Builder().url(url)
        } catch (e: IllegalArgumentException) {
            call.reject("Invalid URL: ${e.message}", e)
            return
        }
        var contentTypeHeader: String? = null
        if (headersObj != null) {
            val keys = headersObj.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                if (headersObj.isNull(key)) continue
                val value = headersObj.optString(key, "")
                if (key.equals("content-type", ignoreCase = true)) {
                    contentTypeHeader = value
                }
                reqBuilder.header(key, value)
            }
        }

        val requestBody = if (method != "GET" && method != "HEAD") {
            val mediaType = (contentTypeHeader ?: "application/octet-stream").toMediaTypeOrNull()
            val bytes = when {
                bodyStr == null -> ByteArray(0)
                bodyEncoding == "base64" -> Base64.decode(bodyStr, Base64.DEFAULT)
                else -> bodyStr.toByteArray(Charsets.UTF_8)
            }
            bytes.toRequestBody(mediaType)
        } else {
            null
        }

        try {
            reqBuilder.method(method, requestBody)
        } catch (e: IllegalArgumentException) {
            call.reject("Invalid HTTP method: ${e.message}", e)
            return
        }

        val builtRequest = reqBuilder.build()
        enqueueWithStaleSocketRetry(client, builtRequest, call, requestId, responseType, attempt = 0)
    }

    private fun isTransientStaleSocketError(e: IOException): Boolean {
        if (e is EOFException || e is SocketException) return true
        val msg = e.message?.lowercase().orEmpty()
        return msg.contains("unexpected end of stream") ||
            msg.contains("connection reset") ||
            msg.contains("broken pipe") ||
            msg.contains("software caused connection abort")
    }

    private fun enqueueWithStaleSocketRetry(
        client: OkHttpClient,
        request: Request,
        call: PluginCall,
        requestId: String?,
        responseType: String,
        attempt: Int,
    ) {
        val okCall = client.newCall(request)
        if (!requestId.isNullOrEmpty()) {
            activeCalls[requestId] = okCall
        }

        okCall.enqueue(object : okhttp3.Callback {
            override fun onFailure(c: Call, e: IOException) {
                if (!c.isCanceled() && attempt == 0 && isTransientStaleSocketError(e)) {
                    // OEM background socket cleanup (e.g. ColorOS/OriginOS NAT reset):
                    // evict dead pooled connections and retry once transparently on a fresh socket.
                    try {
                        baseClient.connectionPool.evictAll()
                    } catch (_: Exception) {
                    }
                    enqueueWithStaleSocketRetry(client, request, call, requestId, responseType, attempt = 1)
                    return
                }
                if (!requestId.isNullOrEmpty()) activeCalls.remove(requestId)
                call.reject(e.message ?: "Network request failed", e)
            }

            override fun onResponse(c: Call, response: okhttp3.Response) {
                if (!requestId.isNullOrEmpty()) activeCalls.remove(requestId)
                response.use { res ->
                    try {
                        val respHeaders = JSObject()
                        for (name in res.headers.names()) {
                            respHeaders.put(name.lowercase(), res.header(name) ?: "")
                        }
                        val setCookies = JSArray()
                        for (cookie in res.headers.values("Set-Cookie")) {
                            setCookies.put(cookie)
                        }

                        val body = res.body
                        // A CDN can ignore Range. For a probe never buffer the full song.
                        val preview = call.getBoolean("audioProbe", false) == true
                        if (!preview && body != null && body.contentLength() > MAX_RESPONSE_BYTES.toLong()) {
                            call.reject("Response exceeds ${MAX_RESPONSE_BYTES / (1024 * 1024)} MB safety limit")
                            return
                        }
                        val rawBytes = if (preview && body != null) {
                            res.peekBody(512L).bytes()
                        } else if (body != null) {
                            body.byteStream().use { stream -> readBoundedBytes(stream, MAX_RESPONSE_BYTES) }
                        } else {
                            ByteArray(0)
                        }

                        val result = JSObject()
                        result.put("status", res.code)
                        result.put("url", res.request.url.toString())
                        result.put("headers", respHeaders)
                        result.put("setCookies", setCookies)

                        if (responseType == "base64") {
                            result.put("body", Base64.encodeToString(rawBytes, Base64.NO_WRAP))
                            result.put("bodyEncoding", "base64")
                        } else {
                            result.put("body", String(rawBytes, Charsets.UTF_8))
                            result.put("bodyEncoding", "utf8")
                        }
                        call.resolve(result)
                    } catch (e: Exception) {
                        call.reject("Failed to read response: ${e.message}", e)
                    }
                }
            }
        })
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        val requestId = call.getString("requestId")
        if (!requestId.isNullOrEmpty()) {
            activeCalls.remove(requestId)?.cancel()
        }
        call.resolve()
    }

    companion object {
        const val MAX_RESPONSE_BYTES = 16 * 1024 * 1024 // 16 MB hard cap to prevent OOM

        fun isAllowedHttpUrl(rawUrl: String?): Boolean {
            val clean = rawUrl?.trim().orEmpty()
            if (clean.isEmpty()) return false
            return try {
                val uri = URI(clean)
                val scheme = uri.scheme?.lowercase()
                (scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()
            } catch (_: Exception) {
                false
            }
        }

        @Throws(IOException::class)
        fun readBoundedBytes(stream: InputStream, maxBytes: Int = MAX_RESPONSE_BYTES): ByteArray {
            val cap = maxBytes.coerceAtLeast(1)
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val n = stream.read(buf)
                if (n == -1) break
                total += n
                if (total > cap) {
                    throw IOException("Response body exceeds $cap bytes safety limit")
                }
                out.write(buf, 0, n)
            }
            return out.toByteArray()
        }

        fun extractHeaderValues(pairs: List<Pair<String, String>>, target: String): List<String> {
            return pairs.filter { it.first.equals(target, ignoreCase = true) }.map { it.second }
        }
    }
}
