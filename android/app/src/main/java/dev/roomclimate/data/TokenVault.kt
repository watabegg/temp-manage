package dev.roomclimate.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Neither plaintext nor encryption key is ever persisted outside Android's private storage/Keystore. */
class TokenVault(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "bearer.enc"))
    private val alias = "room-climate-bearer-v1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(false).build())
        }.generateKey()
    }
    @Synchronized fun read(): String? = runCatching {
        val bytes = file.readFully()
        require(bytes.size > 28 && bytes[0] == 1.toByte())
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(1,13)))
        val plaintext = cipher.doFinal(bytes.copyOfRange(13,bytes.size))
        try { plaintext.toString(Charsets.UTF_8) } finally { plaintext.fill(0) }
    }.getOrNull() // missing key, restore, corruption and OS key invalidation all lead to re-setup
    @Synchronized fun write(token: String) {
        require(token.isNotBlank() && token.none { it.isWhitespace() } && token.length <= 4096)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val plaintext = token.toByteArray()
        val ciphertext = try { byteArrayOf(1) + cipher.iv + cipher.doFinal(plaintext) } finally { plaintext.fill(0) }
        val stream = file.startWrite()
        try { stream.write(ciphertext); file.finishWrite(stream) } catch (e: Exception) { file.failWrite(stream); throw e }
    }
    @Synchronized fun clear() = file.delete()
}
