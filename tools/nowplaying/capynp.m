#include <math.h>
// Capybara Pet's "now playing" helper: reads what's playing anywhere on the Mac (Spotify, YouTube in a browser, Music,
// podcasts, ...) from the system's media service, and sends play, pause, next, previous and seek.
//
// Since macOS 15.4 only Apple's own programs may use that service, so this is a library that Apple's own perl loads:
//   CAPYNP=stream  /usr/bin/perl -e 'use DynaLoader; DynaLoader::dl_load_file($ARGV[0]) or die' capynp.dylib
// prints one JSON line whenever something changes (and every few seconds), and never returns;
//   CAPYNP=toggle|play|pause|next|previous|seek:<seconds> ...  sends that command and exits.
// Build: bash tools/nowplaying/build.sh
#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#include <dlfcn.h>

typedef void (*GetInfoFn)(dispatch_queue_t, void (^)(CFDictionaryRef));
typedef void (*GetPidFn)(dispatch_queue_t, void (^)(int));
typedef void (*GetPlayingFn)(dispatch_queue_t, void (^)(Boolean));
typedef void (*RegisterFn)(dispatch_queue_t);
typedef Boolean (*SendFn)(int, CFDictionaryRef);
typedef void (*SetElapsedFn)(double);

static GetInfoFn getInfo; static GetPidFn getPid; static GetPlayingFn getPlaying;
static RegisterFn registerFor; static SendFn sendCommand; static SetElapsedFn setElapsed;
static NSString *lastArtHash = nil, *lastLine = nil;

static void emit(NSDictionary *d) {
  if (![NSJSONSerialization isValidJSONObject:d]) return;   // never crash on a reading JSON can't hold
  NSData *j = nil;
  @try { j = [NSJSONSerialization dataWithJSONObject:d options:0 error:nil]; } @catch (NSException *e) { return; }
  if (!j) return;
  NSString *line = [[NSString alloc] initWithData:j encoding:NSUTF8StringEncoding];
  if ([line isEqualToString:lastLine] && !d[@"art"]) return;   // nothing new
  lastLine = line;
  fprintf(stdout, "%s\n", line.UTF8String);
  fflush(stdout);
}

static NSString *str(NSDictionary *info, NSString *k) { id v = info[k]; return [v isKindOfClass:NSString.class] ? v : @""; }
// a number, or 0: browsers report an endless length (inf) for live streams, and JSON can't hold it (it crashed the helper)
static double num(NSDictionary *info, NSString *k) { id v = info[k]; double x = [v isKindOfClass:NSNumber.class] ? [v doubleValue] : 0; return isfinite(x) ? x : 0; }

// one reading: the three questions are asked together, and whatever has come back within 0.8 s is reported (the system
// doesn't always answer every one, e.g. for a player without an app bundle; one missing answer must not stop the rest)
static void build(NSDictionary *info, int pid, int playing, NSArray *late) {
  NSMutableDictionary *d = [NSMutableDictionary dictionary];
  NSRunningApplication *app = pid > 0 ? [NSRunningApplication runningApplicationWithProcessIdentifier:pid] : nil;
  d[@"bundle"] = app.bundleIdentifier ?: @"";
  d[@"appName"] = app.localizedName ?: @"";
  d[@"title"] = str(info, @"kMRMediaRemoteNowPlayingInfoTitle");
  d[@"artist"] = str(info, @"kMRMediaRemoteNowPlayingInfoArtist");
  d[@"album"] = str(info, @"kMRMediaRemoteNowPlayingInfoAlbum");
  d[@"duration"] = @(num(info, @"kMRMediaRemoteNowPlayingInfoDuration"));
  d[@"elapsed"] = @(num(info, @"kMRMediaRemoteNowPlayingInfoElapsedTime"));
  double rate = num(info, @"kMRMediaRemoteNowPlayingInfoPlaybackRate");
  d[@"rate"] = @(rate);
  id ts = info[@"kMRMediaRemoteNowPlayingInfoTimestamp"];
  d[@"at"] = @([ts isKindOfClass:NSDate.class] ? [(NSDate *)ts timeIntervalSince1970] * 1000 : [[NSDate date] timeIntervalSince1970] * 1000);
  d[@"playing"] = @(playing >= 0 ? (BOOL)playing : rate > 0);
  if (late.count) d[@"late"] = late;
  // artwork, only when it changes, scaled down to 256 px (Core Graphics, no window server needed) so a line stays small
  id art = info[@"kMRMediaRemoteNowPlayingInfoArtworkData"];
  if ([art isKindOfClass:NSData.class] && [(NSData *)art length] > 0) {
    NSString *hash = [NSString stringWithFormat:@"%lu:%lu", (unsigned long)[(NSData *)art length], (unsigned long)[(NSData *)art hash]];
    if (![hash isEqualToString:lastArtHash]) {
      lastArtHash = hash;
      NSData *out = art;
      CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)art, NULL);
      if (src) {
        NSDictionary *o = @{ (id)kCGImageSourceCreateThumbnailFromImageAlways: @YES, (id)kCGImageSourceThumbnailMaxPixelSize: @256, (id)kCGImageSourceCreateThumbnailWithTransform: @YES };
        CGImageRef thumb = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)o);
        if (thumb) {
          NSMutableData *jpg = [NSMutableData data];
          CGImageDestinationRef dst = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)jpg, CFSTR("public.jpeg"), 1, NULL);
          if (dst) { CGImageDestinationAddImage(dst, thumb, (__bridge CFDictionaryRef)@{ (id)kCGImageDestinationLossyCompressionQuality: @0.82 }); if (CGImageDestinationFinalize(dst)) out = jpg; CFRelease(dst); }
          CGImageRelease(thumb);
        }
        CFRelease(src);
      }
      d[@"art"] = [@"data:image/jpeg;base64," stringByAppendingString:[out base64EncodedStringWithOptions:0]];
    }
  } else if (lastArtHash) { lastArtHash = nil; d[@"art"] = @""; }
  emit(d);
}

static void report(void) {
  __block NSDictionary *info = nil; __block int pid = -1, playing = -1; __block BOOL done = NO;
  void (^finish)(BOOL) = ^(BOOL timeUp) {
    if (done || (!timeUp && (!info || pid == -1 || playing == -1))) return;
    done = YES;
    NSMutableArray *late = [NSMutableArray array];
    if (!info) [late addObject:@"info"]; if (pid == -1) [late addObject:@"app"]; if (playing == -1) [late addObject:@"playing"];
    build(info ?: @{}, pid, playing, late);
  };
  getInfo(dispatch_get_main_queue(), ^(CFDictionaryRef ref) { info = ref ? [(__bridge NSDictionary *)ref copy] : @{}; finish(NO); });
  getPid(dispatch_get_main_queue(), ^(int p) { pid = p; finish(NO); });
  getPlaying(dispatch_get_main_queue(), ^(Boolean b) { playing = b; finish(NO); });
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 800 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ finish(YES); });
}

__attribute__((constructor)) static void capynp(void) {
  const char *mode = getenv("CAPYNP");
  if (!mode) return;   // loaded by something else: do nothing
  void *mr = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_LAZY);
  if (!mr) { fprintf(stdout, "{\"error\":\"no media service\"}\n"); fflush(stdout); exit(2); }
  getInfo = (GetInfoFn)dlsym(mr, "MRMediaRemoteGetNowPlayingInfo");
  getPid = (GetPidFn)dlsym(mr, "MRMediaRemoteGetNowPlayingApplicationPID");
  getPlaying = (GetPlayingFn)dlsym(mr, "MRMediaRemoteGetNowPlayingApplicationIsPlaying");
  registerFor = (RegisterFn)dlsym(mr, "MRMediaRemoteRegisterForNowPlayingNotifications");
  sendCommand = (SendFn)dlsym(mr, "MRMediaRemoteSendCommand");
  setElapsed = (SetElapsedFn)dlsym(mr, "MRMediaRemoteSetElapsedTime");
  if (!getInfo || !getPid || !getPlaying || !sendCommand) { fprintf(stdout, "{\"error\":\"media service changed\"}\n"); fflush(stdout); exit(2); }

  NSString *m = [NSString stringWithUTF8String:mode];
  if (![m isEqualToString:@"stream"]) {
    // 0 play, 1 pause, 2 play/pause, 4 next, 5 previous
    NSDictionary *cmds = @{ @"play": @0, @"pause": @1, @"toggle": @2, @"next": @4, @"previous": @5 };
    if ([m hasPrefix:@"seek:"] && setElapsed) setElapsed([[m substringFromIndex:5] doubleValue]);
    else if (cmds[m]) sendCommand([cmds[m] intValue], NULL);
    [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.25]];   // let the command go out
    exit(0);
  }
  if (registerFor) registerFor(dispatch_get_main_queue());
  for (NSString *n in @[ @"kMRMediaRemoteNowPlayingInfoDidChangeNotification", @"kMRMediaRemoteNowPlayingApplicationIsPlayingDidChangeNotification", @"kMRMediaRemoteNowPlayingApplicationDidChangeNotification" ])
    [[NSNotificationCenter defaultCenter] addObserverForName:n object:nil queue:nil usingBlock:^(NSNotification *note) { report(); }];
  report();
  [NSTimer scheduledTimerWithTimeInterval:3 repeats:YES block:^(NSTimer *t) { report(); }];   // a backstop for apps that don't notify
  // stop when the app that started us goes away (our stdin closes)
  dispatch_source_t src = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, STDIN_FILENO, 0, dispatch_get_main_queue());
  dispatch_source_set_event_handler(src, ^{ char b[64]; if (read(STDIN_FILENO, b, sizeof b) <= 0) exit(0); });
  dispatch_resume(src);
  [[NSRunLoop mainRunLoop] run];
}
