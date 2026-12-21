package io.legado.http

import io.ktor.http.ContentType
import io.ktor.http.content.OutgoingContent
import io.ktor.serialization.ContentConverter
import io.ktor.serialization.kotlinx.KotlinxSerializationConverter
import io.ktor.serialization.kotlinx.serializerForTypeInfo
import io.ktor.server.plugins.BadRequestException
import io.ktor.util.reflect.TypeInfo
import io.ktor.utils.io.ByteReadChannel
import io.ktor.utils.io.readRemaining
import io.legado.decodeStrict
import kotlinx.io.readByteArray
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.InternalSerializationApi
import kotlinx.serialization.MissingFieldException
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset

/**
 * JSON 请求体的解码闸门：**字节不是声明的编码就 400，绝不带着替换字符入库**。
 *
 * 为什么要多这一层（2026-10-30 的真实事故）：Ktor 的 kotlinx 转换器把请求体按
 * `String(bytes, charset)` 解，遇到非法字节走 `REPLACE` —— 一个用 GBK 发中文的客户端
 * （cmd 里的 curl、某些脚本）发来的「体检异常」，会变成四个 `U+FFFD` 加一个残字存进
 * `source.source_group`，接口却回 200。界面上那串乱码既读不懂也搜不到，属于**静默改写用户数据**；
 * 数据一旦落库，原始字节就再也找不回来了。
 *
 * 现在在解码入口做严格解码：错的请求在边界上失败，报错里直接说清「用 UTF-8 发」。
 * 显式声明了 `charset=gbk` 之类的请求仍按声明的编码解 —— 老客户端只要把话说清楚就还能用。
 *
 * 响应方向完全委托给 Ktor 自带的转换器（同一份 [Json] 配置），序列化行为一个字没改。
 */
class StrictJsonConverter(private val format: Json) : ContentConverter {

    private val delegate = KotlinxSerializationConverter(format)

    override suspend fun serialize(
        contentType: ContentType,
        charset: Charset,
        typeInfo: TypeInfo,
        value: Any?,
    ): OutgoingContent? = delegate.serialize(contentType, charset, typeInfo, value)

    @OptIn(InternalSerializationApi::class, ExperimentalSerializationApi::class)
    override suspend fun deserialize(charset: Charset, typeInfo: TypeInfo, content: ByteReadChannel): Any? {
        val bytes = content.readRemaining().readByteArray()
        val text = try {
            decodeStrict(bytes, charset)
        } catch (error: CharacterCodingException) {
            throw InvalidRequestBodyException(invalidBodyEncodingMessage(charset))
        }
        // 不是 kotlinx 能识别的类型（由别的转换器/原始字节负责）时，交回 Ktor 原路径，行为保持不变。
        val serializer = try {
            format.serializersModule.serializerForTypeInfo(typeInfo)
        } catch (error: IllegalArgumentException) {
            return delegate.deserialize(charset, typeInfo, ByteReadChannel(bytes))
        }
        return try {
            format.decodeFromString(serializer, text)
        } catch (error: SerializationException) {
            throw InvalidRequestBodyException(invalidJsonBodyMessage(error))
        }
    }
}

/**
 * 已经转成可对用户展示的中文原因的请求体错误。
 *
 * 保留独立类型是为了让 StatusPages 能从 Ktor 的层层 `BadRequestException` /
 * `ContentTransformationException` 中准确找回这句话，同时不会把 Kotlin 类名、反序列化内部
 * 英文模板或库异常原文透给客户端。
 */
internal class InvalidRequestBodyException(message: String) : BadRequestException(message)

private val JSON_FIELD_PATH = Regex("""at path: (\$[^\s\r\n]*)""")

/** 将 kotlinx.serialization 的失败收敛成中文接口错误，详细 cause 留给服务端日志。 */
@OptIn(ExperimentalSerializationApi::class)
internal fun invalidJsonBodyMessage(error: Throwable): String {
    val causes = generateSequence(error as Throwable?) { it.cause }.toList()
    val missingFields = causes.filterIsInstance<MissingFieldException>()
        .flatMap { it.missingFields }
        .distinct()
    if (missingFields.isNotEmpty()) {
        return "缺少必填字段：${missingFields.joinToString("、")}"
    }
    val rawMessages = causes.mapNotNull { it.message }
    val path = rawMessages.firstNotNullOfOrNull { message ->
        JSON_FIELD_PATH.find(message)?.groupValues?.getOrNull(1)?.takeIf { it != "$" }
    }
    val fieldHint = path?.let { "（字段路径 $it）" }.orEmpty()
    return "请求体 JSON 格式或字段类型不正确$fieldHint，请按接口文档检查字段名、必填项、引号、逗号、括号和值的类型"
}
