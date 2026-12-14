package dev.roomclimate.data

import kotlinx.serialization.*
import kotlinx.serialization.encoding.*
import kotlinx.serialization.json.*

// JSON null on an optional non-null field must not silently become field absence.
@Serializable private data class FeedbackBody(val requestId: String,val rating: FeedbackRequestRating,val observedAt: String,val note: String?=null)
@Serializable private data class ExportFeedbackBody(val feedbackId: String,val rating: ExportFeedbackRecordRating,val observedAt: String,val note: String?=null)
object FeedbackRequestCodec: KSerializer<FeedbackRequest> {
    override val descriptor=FeedbackBody.serializer().descriptor
    override fun deserialize(decoder: Decoder): FeedbackRequest {
        val input=decoder as JsonDecoder;val element=input.decodeJsonElement()
        require(element.jsonObject["note"]!=JsonNull)
        val body=input.json.decodeFromJsonElement<FeedbackBody>(element)
        return FeedbackRequest(body.requestId,body.rating,body.observedAt,body.note)
    }
    override fun serialize(encoder: Encoder,value: FeedbackRequest) {
        val output=encoder as JsonEncoder
        output.encodeJsonElement(output.json.encodeToJsonElement(FeedbackBody(value.requestId,value.rating,value.observedAt,value.note)))
    }
}
object ExportFeedbackRecordCodec: KSerializer<ExportFeedbackRecord> {
    override val descriptor=ExportFeedbackBody.serializer().descriptor
    override fun deserialize(decoder: Decoder): ExportFeedbackRecord {
        val input=decoder as JsonDecoder;val element=input.decodeJsonElement()
        require(element.jsonObject["note"]!=JsonNull)
        val body=input.json.decodeFromJsonElement<ExportFeedbackBody>(element)
        return ExportFeedbackRecord(body.feedbackId,body.rating,body.observedAt,body.note)
    }
    override fun serialize(encoder: Encoder,value: ExportFeedbackRecord) {
        val output=encoder as JsonEncoder
        output.encodeJsonElement(output.json.encodeToJsonElement(ExportFeedbackBody(value.feedbackId,value.rating,value.observedAt,value.note)))
    }
}
