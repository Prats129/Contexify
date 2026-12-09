package ai.contexify.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class AppScreenRequestTest {
  @Test fun encodesMapsInputWithoutChangingTheRoute() {
    val search = AppScreenRequest.resolve("maps_search", "Café & Bakery")
    assertEquals("com.google.android.apps.maps", search.packageId)
    assertEquals("https://www.google.com/maps/search/?api=1&query=Caf%C3%A9+%26+Bakery", search.uri)
    val directions = AppScreenRequest.resolve("maps_directions", "Station&dir_action=navigate")
    assertEquals("https://www.google.com/maps/dir/?api=1&destination=Station%26dir_action%3Dnavigate", directions.uri)
  }

  @Test fun acceptsOnlyReviewedSpotifyContentAndDestinations() {
    val playlist = AppScreenRequest.resolve("spotify_content", "playlist:0sNOF9WDwhWunNAHPD3Baj")
    assertEquals("com.spotify.music", playlist.packageId)
    assertEquals("spotify:playlist:0sNOF9WDwhWunNAHPD3Baj", playlist.uri)
    for ((target, value) in listOf(
      "spotify_content" to "https://open.spotify.com/playlist/0sNOF9WDwhWunNAHPD3Baj",
      "spotify_content" to "user:0sNOF9WDwhWunNAHPD3Baj",
      "maps_search" to "Café\u202e",
      "browser" to "https://example.invalid",
    )) {
      assertThrows(IllegalArgumentException::class.java) { AppScreenRequest.resolve(target, value) }
    }
  }
}
