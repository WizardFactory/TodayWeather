// Verification-only browser boundary for ios/tools/manual/run-tokyo-footer-check.sh (#3313 SC-1).
// Built by that script for the iOS Simulator and injected into the app under test with DYLD_INSERT_LIBRARIES from
// the UI test's launch environment; it is never part of the app bundle. It replaces
// -[UIApplication openURL:options:completionHandler:] (what HandOff.open calls) with a recorder: each URL is appended
// to the file named by TW_HANDOFF_RECORD and reported as opened, so no browser starts and no network request leaves
// the simulator. On load it writes "<record>.loaded", which the test requires before it taps anything.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

static NSString *TWRecordPath(void) {
    NSString *path = NSProcessInfo.processInfo.environment[@"TW_HANDOFF_RECORD"];
    return path.length > 0 ? path : nil;
}

static void TWAppend(NSString *path, NSString *line) {
    NSData *data = [[line stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding];
    if (![NSFileManager.defaultManager fileExistsAtPath:path]) {
        [data writeToFile:path atomically:YES];
        return;
    }
    NSFileHandle *handle = [NSFileHandle fileHandleForWritingAtPath:path];
    [handle seekToEndOfFile];
    [handle writeData:data];
    [handle closeFile];
}

@implementation UIApplication (TWHandoffRecorder)

- (void)tw_recordOpenURL:(NSURL *)url
                 options:(NSDictionary<UIApplicationOpenExternalURLOptionsKey, id> *)options
       completionHandler:(void (^)(BOOL success))completion {
    NSString *path = TWRecordPath();
    if (path != nil) { TWAppend(path, url.absoluteString ?: @""); }
    if (completion != nil) {
        dispatch_async(dispatch_get_main_queue(), ^{ completion(path != nil); });
    }
}

@end

__attribute__((constructor)) static void TWInstallHandoffRecorder(void) {
    NSString *path = TWRecordPath();
    if (path == nil) { return; }
    Method original = class_getInstanceMethod(UIApplication.class, @selector(openURL:options:completionHandler:));
    Method recorder = class_getInstanceMethod(UIApplication.class,
                                              @selector(tw_recordOpenURL:options:completionHandler:));
    if (original == NULL || recorder == NULL) { return; }
    method_exchangeImplementations(original, recorder);
    TWAppend([path stringByAppendingString:@".loaded"], NSProcessInfo.processInfo.processName);
}
