package au.com.rootcauseobd.btclassic

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.util.UUID
import kotlin.concurrent.thread

// Serial Port Profile, the UUID classic ELM327 dongles use.
private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

class BtClassicException(message: String) : CodedException(message)

/**
 * Native mirror of apps/mobile/src/obd/sendGuard.ts (D2). The JS guard is UX;
 * this is the security boundary for classic Bluetooth writes.
 */
internal object SendGuard {
  private val AT_ALLOWED =
    Regex("^(AT(Z|E0|L0|S0|H1|SP0|DPN|RV|I|@1|AT[0-2]|ST[0-9A-F]{2}|CAF1)|STI)$")

  // Service bytes from packages/schemas/safety_policy.json gated list.
  private val GATED_SERVICE_BYTES = setOf(
    0x04, 0x08, 0x10, 0x11, 0x14, 0x27, 0x28, 0x29, 0x2E, 0x2F, 0x30, 0x31,
    0x34, 0x35, 0x36, 0x37, 0x38, 0x3B, 0x3D, 0x85, 0x87,
  )

  /** One command and its closing CR, which is how the dongle ends a command. */
  private val ONE_COMMAND = Regex("^[\\x20-\\x7E]*\r$")

  /** Checks exactly what will be written; returns the reason to refuse it, or null. */
  fun check(raw: String): String? {
    // A CR inside the text would start a second command that nothing checked, and a
    // missing one would join this text to the next write.
    if (!ONE_COMMAND.matches(raw)) return "Send one command at a time."
    val cmd = raw.replace(" ", "").removeSuffix("\r").uppercase()
    if (cmd.isEmpty()) return "Empty command."
    if (cmd.startsWith("AT") || cmd.startsWith("ST")) {
      return if (AT_ALLOWED.matches(cmd)) null
      else "Dongle command $cmd isn't allowed in the read-only app."
    }
    if (!Regex("^([0-9A-F]{2})+$").matches(cmd)) return "Not a valid request."
    val service = cmd.substring(0, 2).toInt(16)
    if (service in GATED_SERVICE_BYTES) {
      return "That request changes the vehicle. Use a paired workshop PC, which runs the safety checks first."
    }
    if (!obdShapeOk(cmd)) return "Request $cmd isn't a read the app allows."
    return null
  }

  private fun obdShapeOk(hex: String): Boolean {
    val mode = hex.substring(0, 2)
    val rest = hex.substring(2)
    return when (mode) {
      "01" -> rest.length in 2..12 && rest.length % 2 == 0
      "02" -> rest.length == 4
      "03", "07", "0A" -> rest.isEmpty()
      "09" -> rest == "00" || rest == "02" || rest == "0A"
      else -> false
    }
  }
}

/**
 * A classic Bluetooth (SPP) serial link to a paired ELM327 dongle. Only lists and
 * connects to already-paired devices; pairing happens in Android settings.
 */
class BtClassicModule : Module() {
  private var socket: BluetoothSocket? = null
  private var reader: Thread? = null

  private val adapter
    get() = (appContext.reactContext?.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

  override fun definition() = ModuleDefinition {
    Name("BtClassic")
    Events("onData", "onDisconnect")

    AsyncFunction("isEnabled") { adapter?.isEnabled == true }

    @SuppressLint("MissingPermission") // the JS side asks for BLUETOOTH_CONNECT first
    AsyncFunction("bondedDevices") {
      val a = adapter ?: throw BtClassicException("This phone has no Bluetooth.")
      a.bondedDevices.map { mapOf("name" to (it.name ?: it.address), "address" to it.address) }
    }

    @SuppressLint("MissingPermission")
    AsyncFunction("connect") { address: String ->
      val a = adapter ?: throw BtClassicException("This phone has no Bluetooth.")
      closeQuietly()
      val device = a.getRemoteDevice(address)
      a.cancelDiscovery()
      val s = device.createRfcommSocketToServiceRecord(SPP_UUID)
      try {
        s.connect()
      } catch (e: IOException) {
        try { s.close() } catch (_: IOException) {}
        throw BtClassicException("Couldn't connect to the dongle. Check it's plugged in and the ignition is on.")
      }
      socket = s
      val input = s.inputStream
      reader = thread(name = "bt-classic-reader", isDaemon = true) {
        val buf = ByteArray(1024)
        try {
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            sendEvent("onData", mapOf("data" to String(buf, 0, n, Charsets.ISO_8859_1)))
          }
        } catch (_: IOException) {
        }
        if (socket === s) {
          socket = null
          sendEvent("onDisconnect", mapOf("reason" to "The dongle disconnected."))
        }
      }
    }

    AsyncFunction("write") { text: String ->
      SendGuard.check(text)?.let { throw BtClassicException(it) }
      val s = socket ?: throw BtClassicException("Not connected to a dongle.")
      try {
        s.outputStream.write(text.toByteArray(Charsets.ISO_8859_1))
        s.outputStream.flush()
      } catch (e: IOException) {
        throw BtClassicException("Lost the connection to the dongle.")
      }
    }

    AsyncFunction("disconnect") { closeQuietly() }

    OnDestroy { closeQuietly() }
  }

  private fun closeQuietly() {
    val s = socket
    socket = null
    try { s?.close() } catch (_: IOException) {}
    reader = null
  }
}
