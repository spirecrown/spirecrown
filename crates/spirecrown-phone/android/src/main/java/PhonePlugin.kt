package com.spirecrown.phone

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationManagerCompat
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging

private const val NOTIFICATIONS = "notifications"
private const val CHANNEL = "turns"

@InvokeArg
class OpenHandlerArgs {
    lateinit var handler: Channel
}

@InvokeArg
class AwakeArgs {
    var on: Boolean = false
}

@InvokeArg
class ShareArgs {
    lateinit var text: String
    lateinit var url: String
}

// The phone apps' native side on Android: turn notifications through Firebase Cloud Messaging,
// the screen kept on, and the system's share sheet.
@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = NOTIFICATIONS),
    ],
)
class PhonePlugin(private val activity: Activity) : Plugin(activity) {
    private var openHandler: Channel? = null
    private var openedRoom: String? = null

    override fun load(webView: WebView) {
        // Channels exist from Android 8.0; the compat call does nothing before it.
        val channel = NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH)
            .setName("Your turn")
            .setDescription("When it's your turn in an online game and Spirecrown isn't on screen.")
            .build()
        NotificationManagerCompat.from(activity).createNotificationChannel(channel)
        opened(activity.intent)
    }

    override fun onNewIntent(intent: Intent) {
        opened(intent)
    }

    override fun onResume() {
        NotificationManagerCompat.from(activity).cancelAll()
    }

    // A tapped notification carries its room; it waits for the handler if the app is starting.
    private fun opened(intent: Intent?) {
        val room = intent?.getStringExtra("room") ?: return
        intent.removeExtra("room")
        openedRoom = room
        sendOpened()
    }

    private fun sendOpened() {
        val handler = openHandler ?: return
        val room = openedRoom ?: return
        openedRoom = null
        handler.send(JSObject().put("room", room))
    }

    @Command
    fun setOpenHandler(invoke: Invoke) {
        openHandler = invoke.parseArgs(OpenHandlerArgs::class.java).handler
        sendOpened()
        invoke.resolve()
    }

    // Whether the phone can take notifications from Firebase at all: the build has its
    // configuration, and the phone has Google Play services.
    private fun pushAvailable(): Boolean {
        val services = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(activity)
        return FirebaseApp.getApps(activity).isNotEmpty() && services == ConnectionResult.SUCCESS
    }

    private fun state(): String {
        if (!pushAvailable()) {
            return "unavailable"
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return if (NotificationManagerCompat.from(activity).areNotificationsEnabled()) "granted" else "denied"
        }
        return when (getPermissionState(NOTIFICATIONS)) {
            PermissionState.GRANTED -> "granted"
            PermissionState.DENIED -> "denied"
            else -> "prompt"
        }
    }

    private fun resolveState(invoke: Invoke) {
        invoke.resolve(JSObject().put("state", state()))
    }

    @Command
    fun notificationState(invoke: Invoke) {
        resolveState(invoke)
    }

    @Command
    fun requestNotifications(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && state() == "prompt") {
            requestPermissionForAlias(NOTIFICATIONS, invoke, "notificationsAnswered")
        } else {
            resolveState(invoke)
        }
    }

    @PermissionCallback
    fun notificationsAnswered(invoke: Invoke) {
        resolveState(invoke)
    }

    @Command
    fun notificationTarget(invoke: Invoke) {
        val messaging = FirebaseMessaging.getInstance()
        messaging.isAutoInitEnabled = true
        messaging.token.addOnCompleteListener { task ->
            if (task.isSuccessful) {
                invoke.resolve(JSObject().put("token", task.result))
            } else {
                invoke.reject(task.exception?.message ?: "No notification token.")
            }
        }
    }

    // The app's notification settings, from Android 8.0; before it, the app's own settings page.
    @Command
    fun openSettings(invoke: Invoke) {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.fromParts("package", activity.packageName, null))
        }
        try {
            activity.startActivity(intent)
            invoke.resolve()
        } catch (error: ActivityNotFoundException) {
            invoke.reject("No settings page for the app's notifications.")
        }
    }

    @Command
    fun keepAwake(invoke: Invoke) {
        val on = invoke.parseArgs(AwakeArgs::class.java).on
        activity.runOnUiThread {
            if (on) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            invoke.resolve()
        }
    }

    @Command
    fun share(invoke: Invoke) {
        val args = invoke.parseArgs(ShareArgs::class.java)
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, "${args.text} ${args.url}")
        activity.startActivity(Intent.createChooser(send, null))
        invoke.resolve()
    }
}
