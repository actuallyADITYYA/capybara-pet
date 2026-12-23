// Capybara Dictation: listens on the microphone and prints what it hears as JSON lines, using Apple's speech
// recognition (on the device when the Mac supports it). Capybara Pet starts it with `open` and reads its stdout file;
// it stops when the --stop file appears, after 60 seconds, or when recognition ends.
//   {"text":"hello there","final":false}   {"text":"Hello there.","final":true}   {"error":"…"}
import AVFoundation
import Foundation
import Speech

func emit(_ obj: [String: Any]) {
    if let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) {
        FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!)
    }
}
func fail(_ msg: String) -> Never { emit(["error": msg]); exit(1) }

let args = CommandLine.arguments
let stopFile = args.firstIndex(of: "--stop").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
let engine = AVAudioEngine()
let request = SFSpeechAudioBufferRecognitionRequest()
var task: SFSpeechRecognitionTask?
var last = ""

func finish() {
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    request.endAudio()
    // the final result normally follows within a second; if it doesn't, send what we have
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { emit(["text": last, "final": true]); exit(0) }
}

func start() {
    guard let rec = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(), rec.isAvailable else { fail("Speech recognition isn't available for this language.") }
    request.shouldReportPartialResults = true
    if rec.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
    let input = engine.inputNode
    input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { buf, _ in request.append(buf) }
    engine.prepare()
    do { try engine.start() } catch { fail("The microphone couldn't start.") }
    task = rec.recognitionTask(with: request) { result, error in
        if let r = result {
            last = r.bestTranscription.formattedString
            emit(["text": last, "final": r.isFinal])
            if r.isFinal { exit(0) }
        } else if let e = error as NSError? {
            if e.code == 1110 || e.code == 216 { emit(["text": last, "final": true]); exit(0) }   // no speech heard / cancelled
            fail(e.localizedDescription)
        }
    }
    let began = Date()
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { t in
        if (stopFile.map { FileManager.default.fileExists(atPath: $0) } ?? false) || Date().timeIntervalSince(began) > 60 { t.invalidate(); finish() }
    }
}

SFSpeechRecognizer.requestAuthorization { status in
    guard status == .authorized else { fail("Speech recognition is off for Capybara Dictation. Turn it on in System Settings > Privacy & Security > Speech Recognition.") }
    AVCaptureDevice.requestAccess(for: .audio) { ok in
        guard ok else { fail("Microphone access is off for Capybara Dictation. Turn it on in System Settings > Privacy & Security > Microphone.") }
        DispatchQueue.main.async { start() }
    }
}
dispatchMain()
