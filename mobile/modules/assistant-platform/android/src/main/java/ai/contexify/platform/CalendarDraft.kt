package ai.contexify.platform

import java.text.Normalizer
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

internal data class CalendarDraft(
  val title: String,
  val day: String,
  val time: String,
  val durationMinutes: Int?,
) {
  data class Event(val title: String, val start: Long, val end: Long?)

  fun resolve(now: Instant, zone: ZoneId): Event {
    val name = Normalizer.normalize(title.trim(), Normalizer.Form.NFC)
    require(name.codePointCount(0, name.length) in 1..120 &&
      name.none { it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' })
    require(durationMinutes == null || durationMinutes in 1..1440)
    require(time.matches(Regex("[0-9]{2}:[0-9]{2}")))
    val date = when (day) {
      "today" -> now.atZone(zone).toLocalDate()
      "tomorrow" -> now.atZone(zone).toLocalDate().plusDays(1)
      else -> {
        require(day.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")))
        LocalDate.parse(day)
      }
    }
    val local = LocalDateTime.of(date, LocalTime.parse(time))
    val offsets = zone.rules.getValidOffsets(local)
    require(offsets.size == 1) { "The event time is skipped or repeated in this time zone." }
    val start = local.toInstant(offsets.single())
    require(start.isAfter(now))
    return Event(name, start.toEpochMilli(), durationMinutes?.let { start.plusSeconds(it * 60L).toEpochMilli() })
  }
}
