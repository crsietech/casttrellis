package com.wirelessdebugconnect.companion

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.webrtc.*

/**
 * Android CameraX / WebRTC Companion Activity for Wireless Debug Connect.
 * Streams live hardware-encoded H.264 camera video (+ optional mic audio) over local Wi-Fi
 * or USB (via `adb reverse tcp:8765 tcp:8765`) to the Windows desktop application.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var urlInput: EditText
    private lateinit var audioCheckbox: CheckBox
    private lateinit var statusText: TextView
    private lateinit var startStopBtn: Button
    private lateinit var switchCameraBtn: Button

    private val okHttp = OkHttpClient()
    private var webSocket: WebSocket? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var videoCapturer: CameraVideoCapturer? = null
    private var eglBase: EglBase? = null
    private var isStreaming = false
    private var useFrontCamera = false

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
            val camGranted = grants[Manifest.permission.CAMERA] == true
            if (camGranted) {
                startStreaming()
            } else {
                statusText.text = "Camera permission is required to stream."
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        urlInput = findViewById(R.id.signalingUrlInput)
        audioCheckbox = findViewById(R.id.audioCheckbox)
        statusText = findViewById(R.id.statusText)
        startStopBtn = findViewById(R.id.startStopButton)
        switchCameraBtn = findViewById(R.id.switchCameraButton)

        // Default to adb reverse localhost URL; user can also enter ws://<PC_IP>:8765
        urlInput.setText("ws://127.0.0.1:8765")

        startStopBtn.setOnClickListener {
            if (isStreaming) {
                stopStreaming()
            } else {
                ensurePermissionsAndStart()
            }
        }

        switchCameraBtn.setOnClickListener {
            switchCamera()
        }
    }

    private fun ensurePermissionsAndStart() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.CAMERA)
        }
        if (audioCheckbox.isChecked &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }

        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else {
            startStreaming()
        }
    }

    private fun startStreaming() {
        val url = urlInput.text.toString().trim()
        if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
            statusText.text = "Enter a valid local ws:// URL from Wireless Debug Connect."
            return
        }

        statusText.text = "Connecting to $url..."
        // Start foreground camera service while Activity is visible in foreground (Android 14 requirement)
        val serviceIntent = Intent(this, CameraStreamService::class.java)
        ContextCompat.startForegroundService(this, serviceIntent)
        initWebRTC()

        val request = Request.Builder().url(url).build()
        webSocket = okHttp.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                runOnUiThread {
                    isStreaming = true
                    startStopBtn.text = "Stop Camera Stream"
                    statusText.text = "Connected. Negotiating WebRTC..."
                    createOffer()
                }
            }

            override fun onMessage(ws: WebSocket, text: String) {
                handleSignalingMessage(text)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                runOnUiThread {
                    statusText.text = "Connection error: ${t.message}"
                    stopStreaming()
                }
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                runOnUiThread { stopStreaming() }
            }
        })
    }

    private fun initWebRTC() {
        eglBase = EglBase.create()
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(this).createInitializationOptions()
        )

        val encoderFactory = DefaultVideoEncoderFactory(eglBase!!.eglBaseContext, true, true)
        val decoderFactory = DefaultVideoDecoderFactory(eglBase!!.eglBaseContext)

        peerConnectionFactory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(encoderFactory)
            .setVideoDecoderFactory(decoderFactory)
            .createPeerConnectionFactory()

        val rtcConfig = PeerConnection.RTCConfiguration(emptyList())
        peerConnection = peerConnectionFactory?.createPeerConnection(
            rtcConfig,
            object : PeerConnection.Observer {
                override fun onIceCandidate(candidate: IceCandidate) {
                    val payload = JSONObject().apply {
                        put("candidate", candidate.sdp)
                        put("sdpMid", candidate.sdpMid)
                        put("sdpMLineIndex", candidate.sdpMLineIndex)
                    }
                    sendSignal("ice-candidate", payload)
                }

                override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
                    runOnUiThread {
                        statusText.text = "Stream state: $newState"
                    }
                }

                override fun onSignalingChange(p0: PeerConnection.SignalingState?) {}
                override fun onIceConnectionChange(p0: PeerConnection.IceConnectionState?) {}
                override fun onIceConnectionReceivingChange(p0: Boolean) {}
                override fun onIceGatheringChange(p0: PeerConnection.IceGatheringState?) {}
                override fun onIceCandidatesRemoved(p0: Array<out IceCandidate>?) {}
                override fun onAddStream(p0: MediaStream?) {}
                override fun onRemoveStream(p0: MediaStream?) {}
                override fun onDataChannel(p0: DataChannel?) {}
                override fun onRenegotiationNeeded() {}
            }
        )

        val enumerator = Camera2Enumerator(this)
        val deviceName = enumerator.deviceNames.firstOrNull { name ->
            if (useFrontCamera) enumerator.isFrontFacing(name) else enumerator.isBackFacing(name)
        } ?: enumerator.deviceNames.first()

        videoCapturer = enumerator.createCapturer(deviceName, null)
        val surfaceHelper = SurfaceTextureHelper.create("CaptureThread", eglBase!!.eglBaseContext)
        val videoSource = peerConnectionFactory!!.createVideoSource(false)
        videoCapturer?.initialize(surfaceHelper, this, videoSource.capturerObserver)
        videoCapturer?.startCapture(1280, 720, 30)

        val videoTrack = peerConnectionFactory!!.createVideoTrack("ARDAMSv0", videoSource)
        peerConnection?.addTrack(videoTrack, listOf("ARDAMS"))

        if (audioCheckbox.isChecked &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            val audioSource = peerConnectionFactory!!.createAudioSource(MediaConstraints())
            val audioTrack = peerConnectionFactory!!.createAudioTrack("ARDAMSa0", audioSource)
            peerConnection?.addTrack(audioTrack, listOf("ARDAMS"))
        }
    }

    private fun createOffer() {
        peerConnection?.createOffer(object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription) {
                peerConnection?.setLocalDescription(this, sdp)
                val payload = JSONObject().apply {
                    put("type", sdp.type.canonicalForm())
                    put("sdp", sdp.description)
                }
                sendSignal("offer", payload)
            }

            override fun onSetSuccess() {}
            override fun onCreateFailure(err: String?) {}
            override fun onSetFailure(err: String?) {}
        }, MediaConstraints())
    }

    private fun handleSignalingMessage(raw: String) {
        val json = JSONObject(raw)
        when (json.optString("type")) {
            "answer" -> {
                val payload = json.getJSONObject("payload")
                val sdp = SessionDescription(
                    SessionDescription.Type.ANSWER,
                    payload.getString("sdp")
                )
                peerConnection?.setRemoteDescription(object : SdpObserver {
                    override fun onCreateSuccess(p0: SessionDescription?) {}
                    override fun onSetSuccess() {}
                    override fun onCreateFailure(p0: String?) {}
                    override fun onSetFailure(p0: String?) {}
                }, sdp)
            }
            "ice-candidate" -> {
                val payload = json.getJSONObject("payload")
                peerConnection?.addIceCandidate(
                    IceCandidate(
                        payload.getString("sdpMid"),
                        payload.getInt("sdpMLineIndex"),
                        payload.getString("candidate")
                    )
                )
            }
            "control" -> {
                val payload = json.optJSONObject("payload")
                if (payload?.optString("action") == "switch_camera") {
                    runOnUiThread { switchCamera() }
                }
            }
        }
    }

    private fun switchCamera() {
        useFrontCamera = !useFrontCamera
        videoCapturer?.switchCamera(null)
    }

    private fun sendSignal(type: String, payload: JSONObject) {
        val msg = JSONObject().apply {
            put("type", type)
            put("payload", payload)
        }
        webSocket?.send(msg.toString())
    }

    private fun stopStreaming() {
        isStreaming = false
        startStopBtn.text = "Start Camera Stream"
        statusText.text = "Camera stream stopped."
        stopService(Intent(this, CameraStreamService::class.java))
        webSocket?.close(1000, "Stopped by user")
        webSocket = null
        try {
            videoCapturer?.stopCapture()
        } catch (_: Exception) {
        }
        videoCapturer?.dispose()
        videoCapturer = null
        peerConnection?.close()
        peerConnection = null
        peerConnectionFactory?.dispose()
        peerConnectionFactory = null
        eglBase?.release()
        eglBase = null
    }

    override fun onDestroy() {
        super.onDestroy()
        stopStreaming()
    }
}
