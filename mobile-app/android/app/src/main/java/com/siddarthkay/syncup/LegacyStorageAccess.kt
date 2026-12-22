package com.siddarthkay.syncup

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

/**
 * Reach into shared storage on Android 10 and older, where "All files access"
 * does not exist. It comes from the storage runtime permission, together with
 * android:requestLegacyExternalStorage in the manifest on Android 10. Without
 * either, syncthing gets "permission denied" on a folder under /storage.
 */
object LegacyStorageAccess {
    private const val REQUEST_CODE = 1002

    enum class Step { NONE, ASK, OPEN_SETTINGS }

    /**
     * Android stops showing the permission dialog once the user ticks "Don't
     * ask again", and refuses later requests without any UI. The rationale
     * flag is false then, but also before the very first request, so only
     * having asked before tells the two apart.
     */
    fun nextStep(granted: Boolean, askedBefore: Boolean, canShowRationale: Boolean): Step = when {
        granted -> Step.NONE
        askedBefore && !canShowRationale -> Step.OPEN_SETTINGS
        else -> Step.ASK
    }

    fun isGranted(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
            PackageManager.PERMISSION_GRANTED

    /** Returns whether anything was put in front of the user. */
    fun request(activity: Activity): Boolean {
        val step = nextStep(
            granted = isGranted(activity),
            askedBefore = SyncthingPrefs.getLegacyStorageAsked(activity),
            canShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
                activity,
                Manifest.permission.WRITE_EXTERNAL_STORAGE,
            ),
        )
        when (step) {
            Step.NONE -> return false
            Step.ASK -> ask(activity)
            Step.OPEN_SETTINGS -> openAppSettings(activity)
        }
        return true
    }

    private fun ask(activity: Activity) {
        SyncthingPrefs.setLegacyStorageAsked(activity, true)
        val permissions = arrayOf(
            Manifest.permission.READ_EXTERNAL_STORAGE,
            Manifest.permission.WRITE_EXTERNAL_STORAGE,
        )
        ActivityCompat.requestPermissions(activity, permissions, REQUEST_CODE)
    }

    private fun openAppSettings(activity: Activity) {
        val app = Uri.parse("package:" + activity.packageName)
        activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app))
    }
}
