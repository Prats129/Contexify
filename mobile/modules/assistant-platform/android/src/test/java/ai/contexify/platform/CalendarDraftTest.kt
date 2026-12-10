package ai.contexify.platform

import java.time.DateTimeException
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class CalendarDraftTest {
  private val now = Instant.parse("2026-12-08T18:35:00Z")
  private val zone = ZoneId.of("Asia/Kolkata")

  @Test fun resolvesRelativeDateInTheDeviceTimeZone() {
    val event = CalendarDraft(" Team meeting ", "tomorrow", "15:00", 30).resolve(now, zone)
    assertEquals("Team meeting", event.title)
    assertEquals(Instant.parse("2026-12-10T09:30:00Z").toEpochMilli(), event.start)
    assertEquals(Instant.parse("2026-12-10T10:00:00Z").toEpochMilli(), event.end)
  }

  @Test fun leavesTheEndTimeToTheEditorWhenDurationIsMissing() {
    val event = CalendarDraft("Meeting", "today", "09:00", null).resolve(now, zone)
    assertNull(event.end)
  }

  @Test fun rejectsPastInvalidAndAmbiguousDates() {
    assertThrows(IllegalArgumentException::class.java) {
      CalendarDraft("Meeting", "today", "00:00", 30).resolve(now, zone)
    }
    assertThrows(DateTimeException::class.java) {
      CalendarDraft("Meeting", "2027-02-29", "15:00", 30).resolve(now, zone)
    }
    val chicago = ZoneId.of("America/Chicago")
    assertThrows(IllegalArgumentException::class.java) {
      CalendarDraft("Meeting", "2027-03-14", "02:30", 30).resolve(now, chicago)
    }
    assertThrows(IllegalArgumentException::class.java) {
      CalendarDraft("Meeting", "2027-11-07", "01:30", 30).resolve(now, chicago)
    }
  }
}
