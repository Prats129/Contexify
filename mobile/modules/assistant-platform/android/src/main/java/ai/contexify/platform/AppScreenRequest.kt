package ai.contexify.platform

import java.net.URLEncoder

/** Only compiled routes. The caller supplies a place or Spotify content ID. */
internal object AppScreenRequest {
  data class Destination(val packageId: String, val uri: String)

  private val spotifyContent = Regex("(track|album|artist|playlist):[A-Za-z0-9]{22}")

  fun resolve(target: String, value: String): Destination = when (target) {
    "maps_search", "maps_directions" -> {
      val place = value.trim()
      require(place.length in 1..120 &&
        place.none { it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' })
      val route = if (target == "maps_search") "search/?api=1&query=" else "dir/?api=1&destination="
      val query = URLEncoder.encode(place, "UTF-8")
      Destination("com.google.android.apps.maps", "https://www.google.com/maps/$route$query")
    }
    "spotify_content" -> {
      require(spotifyContent.matches(value))
      Destination("com.spotify.music", "spotify:$value")
    }
    else -> throw IllegalArgumentException("Unsupported app screen.")
  }
}
