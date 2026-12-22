package com.siddarthkay.syncup

import com.siddarthkay.syncup.LegacyStorageAccess.Step
import org.junit.Assert.assertEquals
import org.junit.Test

class LegacyStorageAccessTest {

    @Test
    fun `granted needs nothing`() {
        assertEquals(Step.NONE, LegacyStorageAccess.nextStep(granted = true, askedBefore = true, canShowRationale = false))
        assertEquals(Step.NONE, LegacyStorageAccess.nextStep(granted = true, askedBefore = false, canShowRationale = false))
    }

    @Test
    fun `first request shows the system dialog`() {
        assertEquals(Step.ASK, LegacyStorageAccess.nextStep(granted = false, askedBefore = false, canShowRationale = false))
    }

    @Test
    fun `plain refusal can be asked again`() {
        assertEquals(Step.ASK, LegacyStorageAccess.nextStep(granted = false, askedBefore = true, canShowRationale = true))
    }

    @Test
    fun `refusal with dont ask again goes to app settings`() {
        assertEquals(Step.OPEN_SETTINGS, LegacyStorageAccess.nextStep(granted = false, askedBefore = true, canShowRationale = false))
    }
}
