package dev.roomclimate

import dev.roomclimate.data.*
import kotlinx.serialization.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.math.BigDecimal

class ContractFixtureTest {
    private val fixtures=File(System.getProperty("contractsDir"),"fixtures").listFiles()!!.filter{it.extension=="json"}
    @Suppress("UNCHECKED_CAST") private fun normalize(value: JsonElement): Any? = when(value) {
        JsonNull->null
        is JsonObject->value.mapValues{normalize(it.value)}
        is JsonArray->value.map{normalize(it)}
        is JsonPrimitive->if(value.isString)value.content else value.booleanOrNull ?: BigDecimal(value.content).stripTrailingZeros()
    }
    @Suppress("UNCHECKED_CAST") private fun roundTrip(serializer: KSerializer<*>,body: JsonElement) {
        val codec=serializer as KSerializer<Any>
        val decoded=Wire.decodeFromJsonElement(codec,body)
        assertEquals(normalize(body),normalize(Wire.encodeToJsonElement(codec,decoded)))
    }
    private fun requestCodec(operation: String): KSerializer<*>? = when(operation) {
        "recordNotificationReceipt"->JobsReceiptRequest.serializer()
        "registerDevice"->DeviceRegisterRequest.serializer();"syncPresence"->PresenceSyncRequest.serializer()
        "updateSettings"->SettingsUpdateRequest.serializer();"updateControlSession"->SessionRequest.serializer()
        "createCommand"->CommandRequest.serializer();"createFeedback"->FeedbackRequest.serializer()
        "enqueueEvaluation"->JobsEvaluateRequest.serializer();"testNotification"->JobsNotificationTestRequest.serializer();else->null
    }
    private fun responseCodec(operation: String): KSerializer<*> = when(operation) {
        "recordNotificationReceipt"->JobsReceiptResponse.serializer()
        "getHealth"->Health.serializer();"getStatus"->Status.serializer();"getSettings","updateSettings"->SettingsResponse.serializer()
        "registerDevice"->DeviceRegisterResponse.serializer();"syncPresence"->PresenceSyncResponse.serializer()
        "updateControlSession"->SessionResponse.serializer();"createCommand","getCommand"->CommandRecord.serializer()
        "getSeries"->SeriesResponse.serializer();"getEvents"->EventsResponse.serializer();"createFeedback"->FeedbackResponse.serializer()
        "enqueueEvaluation","testNotification"->JobsAccepted.serializer();"exportData"->ExportPage.serializer()
        else->error("No codec: $operation")
    }
    @Test fun generatedTypesMatchTheCurrentContract() {
        val digest=java.security.MessageDigest.getInstance("SHA-256")
        File(System.getProperty("contractsDir"),"schemas").listFiles()!!.filter{it.extension=="json"}.sortedBy{it.name}.forEach {file->digest.update(file.name.toByteArray());digest.update(file.readBytes())}
        assertEquals(CONTRACT_SCHEMA_SHA,digest.digest().joinToString(""){"%02x".format(it)})
    }
    @Test fun everyValidFixturePreservesRequiredNullsAndWireKeys() {
        assertTrue(fixtures.size>=70)
        fixtures.forEach {file->
            try {
                val fixture=Wire.parseToJsonElement(file.readText()).jsonObject
                val operation=fixture.getValue("operationId").jsonPrimitive.content
                val request=fixture.getValue("request").jsonObject
                if(fixture.getValue("requestValid").jsonPrimitive.boolean && "body" in request)requestCodec(operation)?.let {roundTrip(it,request.getValue("body"))}
                if(fixture.getValue("requestValid").jsonPrimitive.boolean) {
                    val codec=when(operation){"getSeries"->SeriesQuery.serializer();"getEvents"->EventsQuery.serializer();"exportData"->ExportQuery.serializer();else->null}
                    codec?.let { roundTrip(it,request.getValue("query")) }
                }
                val response=fixture["response"]?.jsonObject ?: return@forEach
                if(fixture["responseValid"]?.jsonPrimitive?.boolean!=true)return@forEach
                val body=response.getValue("body")
                if(response["mediaType"]?.jsonPrimitive?.content=="text/csv") {
                    assertTrue(body.jsonPrimitive.content.startsWith("schemaVersion,type,at,dataJson"));return@forEach
                }
                roundTrip(if(response.getValue("status").jsonPrimitive.int>=400)Error.serializer()else responseCodec(operation),body)
            } catch(e: Throwable){throw AssertionError(file.name,e)}
        }
    }
    @Test fun invalidBodyFixturesAreRejectedAtTheWireBoundary() {
        listOf("status-missing-is-not-null","status-non-utc-time","command-unknown-result","series-gap-is-not-zero").forEach {name->
            val f=Wire.parseToJsonElement(fixtures.single{it.name=="$name.json"}.readText()).jsonObject
            val operation=f.getValue("operationId").jsonPrimitive.content
            assertThrows(Exception::class.java){roundTrip(responseCodec(operation),f.getValue("response").jsonObject.getValue("body"))}
        }
        listOf("feedback-note-null","device-register-extra-field","command-invalid-step","command-outside-range","settings-reversed-band","presence-too-many-history","session-unknown-action","settings-missing-version").forEach {name->
            val f=Wire.parseToJsonElement(fixtures.single{it.name=="$name.json"}.readText()).jsonObject
            assertThrows(Exception::class.java){roundTrip(requestCodec(f.getValue("operationId").jsonPrimitive.content)!!,f.getValue("request").jsonObject.getValue("body"))}
        }
    }
}
