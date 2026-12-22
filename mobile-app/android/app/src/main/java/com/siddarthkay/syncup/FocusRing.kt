package com.siddarthkay.syncup

import android.graphics.Color
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.View
import android.view.inspector.WindowInspector
import java.lang.ref.WeakReference
import java.util.WeakHashMap

/**
 * Draws a ring around the view that holds focus while the app is driven with
 * a remote, a D-pad or a keyboard.
 *
 * React Native moves focus natively but does not tell JS about it for
 * touchables on Android (still so in 0.86), so the highlight in Focusable.tsx
 * never shows. TVs also switch the platform's own focus highlight off. Without
 * this a TV user cannot see where they are (siddarthkay/syncup#75).
 *
 * Every React Native Modal is a window of its own with its own focus, so all
 * of the app's windows are watched. Listing them needs Android 10; before
 * that only the window handed to [watch] gets a ring.
 */
class FocusRing(density: Float) {
    private val ring = GradientDrawable().apply {
        setStroke((3 * density).toInt(), Color.WHITE)
        setColor(Color.argb(56, 31, 111, 235))
        cornerRadius = 8 * density
    }
    private val watched = WeakHashMap<View, Unit>()
    private var ringed = WeakReference<View>(null)
    private var foregroundBefore: Drawable? = null

    fun watch(window: View) {
        if (watched.put(window, Unit) != null) return
        val observer = window.viewTreeObserver
        observer.addOnWindowFocusChangeListener {
            watchNewWindows()
            update()
        }
        observer.addOnGlobalFocusChangeListener { _, _ -> update() }
        observer.addOnTouchModeChangeListener { update() }
        // A view that took focus before it was attached arrives focused
        // without a focus event. hasTVPreferredFocus does that at launch.
        observer.addOnGlobalLayoutListener { update() }
    }

    private fun watchNewWindows() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            WindowInspector.getGlobalWindowViews().forEach(::watch)
        }
    }

    private fun update() {
        val active = watched.keys.firstOrNull { it.hasWindowFocus() }
        // Touching a text field focuses it too; that needs no ring.
        moveTo(active?.findFocus()?.takeUnless { it.isInTouchMode })
    }

    private fun moveTo(target: View?) {
        val current = ringed.get()
        if (current === target) return
        current?.foreground = foregroundBefore
        foregroundBefore = target?.foreground
        target?.foreground = ring
        ringed = WeakReference(target)
    }
}
