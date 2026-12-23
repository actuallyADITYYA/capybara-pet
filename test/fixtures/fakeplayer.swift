// A stand-in music player for tests: plays a quiet tone, announces "Test Song" to macOS's Now Playing like Spotify or
// a browser would, and prints every command it receives (play, pause, toggle, next, previous, seek) on stdout.
import AppKit
import AVFoundation
import MediaPlayer

let wav = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let player = try! AVAudioPlayer(contentsOf: URL(fileURLWithPath: wav))
player.numberOfLoops = -1
player.volume = 0.05
var art = NSImage(size: NSSize(width: 64, height: 64))
art.lockFocus(); NSColor(red: 0.88, green: 0.25, blue: 0.38, alpha: 1).setFill(); NSRect(x: 0, y: 0, width: 64, height: 64).fill(); art.unlockFocus()
func say(_ s: String) { print(s); fflush(stdout) }
func publish() {
  MPNowPlayingInfoCenter.default().nowPlayingInfo = [
    MPMediaItemPropertyTitle: "Test Song", MPMediaItemPropertyArtist: "Capy Band", MPMediaItemPropertyAlbumTitle: "Notch Sessions",
    MPMediaItemPropertyPlaybackDuration: 180.0, MPNowPlayingInfoPropertyElapsedPlaybackTime: player.currentTime,
    MPNowPlayingInfoPropertyPlaybackRate: player.isPlaying ? 1.0 : 0.0,
    MPMediaItemPropertyArtwork: MPMediaItemArtwork(boundsSize: art.size) { _ in art },
  ]
  MPNowPlayingInfoCenter.default().playbackState = player.isPlaying ? .playing : .paused
}
let c = MPRemoteCommandCenter.shared()
c.playCommand.addTarget { _ in player.play(); publish(); say("play"); return .success }
c.pauseCommand.addTarget { _ in player.pause(); publish(); say("pause"); return .success }
c.togglePlayPauseCommand.addTarget { _ in if player.isPlaying { player.pause() } else { player.play() }; publish(); say("toggle"); return .success }
c.nextTrackCommand.addTarget { _ in say("next"); return .success }
c.previousTrackCommand.addTarget { _ in say("previous"); return .success }
c.changePlaybackPositionCommand.addTarget { e in
  if let p = e as? MPChangePlaybackPositionCommandEvent { player.currentTime = p.positionTime; publish(); say("seek \(Int(p.positionTime))") }
  return .success
}
player.play()
publish()
say("ready")
// quit when the test goes away
FileHandle.standardInput.readabilityHandler = { h in if h.availableData.isEmpty { exit(0) } }
app.run()
