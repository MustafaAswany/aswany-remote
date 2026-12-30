// macOS backend for Aswany Remote: input injection, screen capture, apps, stats, menu-bar icon.
#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#import <WebKit/WebKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <mach/mach.h>
#include <sys/sysctl.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include "mac_darwin.h"
#include "_cgo_export.h"

static CGEventFlags gFlags = 0;
static int gBtnDown[3];
static double gLastClickT[3];
static int gClickCnt[3];
static CGPoint gLastClickP;

static double nowSec(void) { return [NSDate timeIntervalSinceReferenceDate]; }

static CGPoint curPos(void) {
    CGEventRef e = CGEventCreate(NULL);
    CGPoint p = CGEventGetLocation(e);
    CFRelease(e);
    return p;
}

static CGDirectDisplayID displayAt(CGPoint p) {
    CGDirectDisplayID d = 0;
    uint32_t n = 0;
    CGGetDisplaysWithPoint(p, 1, &d, &n);
    if (n == 0) d = CGMainDisplayID();
    return d;
}

void mac_cursor(double *x, double *y) {
    CGPoint p = curPos();
    *x = p.x;
    *y = p.y;
}

void mac_display(double x, double y, double *l, double *t, double *w, double *h) {
    CGRect r = CGDisplayBounds(displayAt(CGPointMake(x, y)));
    *l = r.origin.x;
    *t = r.origin.y;
    *w = r.size.width;
    *h = r.size.height;
}

static void postMouse(CGEventType type, CGPoint p, CGMouseButton b, int clicks) {
    CGEventRef e = CGEventCreateMouseEvent(NULL, type, p, b);
    if (!e) return;
    if (clicks > 0) CGEventSetIntegerValueField(e, kCGMouseEventClickState, clicks);
    CGEventSetFlags(e, gFlags);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}

static void moveTo(CGPoint q) {
    CGEventType t = kCGEventMouseMoved;
    CGMouseButton b = kCGMouseButtonLeft;
    if (gBtnDown[0]) {
        t = kCGEventLeftMouseDragged;
    } else if (gBtnDown[1]) {
        t = kCGEventRightMouseDragged;
        b = kCGMouseButtonRight;
    } else if (gBtnDown[2]) {
        t = kCGEventOtherMouseDragged;
        b = kCGMouseButtonCenter;
    }
    postMouse(t, q, b, 0);
}

void mac_move(double dx, double dy) {
    CGPoint p = curPos();
    CGPoint q = CGPointMake(p.x + dx, p.y + dy);
    uint32_t n = 0;
    CGDirectDisplayID d;
    CGGetDisplaysWithPoint(q, 1, &d, &n);
    if (n == 0) {
        // Keep the pointer on the screen it is on.
        CGRect r = CGDisplayBounds(displayAt(p));
        q.x = fmin(fmax(q.x, r.origin.x), r.origin.x + r.size.width - 1);
        q.y = fmin(fmax(q.y, r.origin.y), r.origin.y + r.size.height - 1);
    }
    moveTo(q);
}

void mac_moveto(double x, double y) { moveTo(CGPointMake(x, y)); }

void mac_button(int b, int down) {
    if (b < 0 || b > 2) return;
    CGPoint p = curPos();
    CGEventType t;
    CGMouseButton mb;
    if (b == 0) {
        t = down ? kCGEventLeftMouseDown : kCGEventLeftMouseUp;
        mb = kCGMouseButtonLeft;
    } else if (b == 1) {
        t = down ? kCGEventRightMouseDown : kCGEventRightMouseUp;
        mb = kCGMouseButtonRight;
    } else {
        t = down ? kCGEventOtherMouseDown : kCGEventOtherMouseUp;
        mb = kCGMouseButtonCenter;
    }
    if (down) {
        double n = nowSec();
        // macOS needs the click count on the event itself for double and triple clicks.
        if (n - gLastClickT[b] < 0.45 && hypot(p.x - gLastClickP.x, p.y - gLastClickP.y) < 6) gClickCnt[b]++;
        else gClickCnt[b] = 1;
        gLastClickT[b] = n;
        gLastClickP = p;
    }
    gBtnDown[b] = down;
    postMouse(t, p, mb, gClickCnt[b] ? gClickCnt[b] : 1);
}

void mac_scroll(int dx, int dy) {
    CGEventRef e = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitPixel, 2, (int32_t)dy, (int32_t)dx);
    if (!e) return;
    CGEventSetFlags(e, gFlags);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}

static CGEventFlags flagFor(int kc) {
    switch (kc) {
    case 55: case 54: return kCGEventFlagMaskCommand;
    case 56: case 60: return kCGEventFlagMaskShift;
    case 58: case 61: return kCGEventFlagMaskAlternate;
    case 59: case 62: return kCGEventFlagMaskControl;
    }
    return 0;
}

void mac_key(int kc, int down) {
    CGEventFlags f = flagFor(kc);
    if (f) {
        if (down) gFlags |= f;
        else gFlags &= ~f;
    }
    CGEventRef e = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)kc, down ? true : false);
    if (!e) return;
    CGEventFlags fl = gFlags;
    if (kc >= 123 && kc <= 126) fl |= kCGEventFlagMaskNumericPad | kCGEventFlagMaskSecondaryFn;
    else if (kc == 114 || kc == 115 || kc == 116 || kc == 117 || kc == 119 || kc == 121) fl |= kCGEventFlagMaskSecondaryFn;
    CGEventSetFlags(e, fl);
    CGEventPost(kCGHIDEventTap, e);
    CFRelease(e);
}

void mac_text(const char *s) {
    @autoreleasepool {
        NSString *str = [NSString stringWithUTF8String:s];
        if (!str) return;
        NSUInteger i = 0;
        while (i < str.length) {
            NSRange r = [str rangeOfComposedCharacterSequenceAtIndex:i];
            UniChar buf[16];
            NSUInteger len = r.length > 16 ? 16 : r.length;
            [str getCharacters:buf range:NSMakeRange(r.location, len)];
            for (int down = 1; down >= 0; down--) {
                CGEventRef e = CGEventCreateKeyboardEvent(NULL, 0, down ? true : false);
                if (!e) continue;
                CGEventSetFlags(e, 0);
                CGEventKeyboardSetUnicodeString(e, len, buf);
                CGEventPost(kCGHIDEventTap, e);
                CFRelease(e);
            }
            i = r.location + r.length;
        }
    }
}

void mac_media(int key) {
    @autoreleasepool {
        for (int down = 1; down >= 0; down--) {
            NSEvent *ev = [NSEvent otherEventWithType:NSEventTypeSystemDefined
                                             location:NSZeroPoint
                                        modifierFlags:(down ? 0xa00 : 0xb00)
                                            timestamp:0
                                         windowNumber:0
                                              context:nil
                                              subtype:8
                                                data1:((key << 16) | ((down ? 0xa : 0xb) << 8))
                                                data2:-1];
            CGEventRef ce = [ev CGEvent];
            if (ce) CGEventPost(kCGHIDEventTap, ce);
        }
    }
}

// ScreenCaptureKit (macOS 14+) sees every window, including video and GPU content.
static SCShareableContent *gSCContent API_AVAILABLE(macos(12.3));
static double gSCAt;

static CGImageRef sckCapture(CGDirectDisplayID did, int tw, int th) API_AVAILABLE(macos(14.0)) {
    __block SCShareableContent *content = nil;
    @synchronized([NSApplication class]) {
        if (gSCContent && nowSec() - gSCAt < 5) content = gSCContent;
    }
    if (!content) {
        dispatch_semaphore_t s1 = dispatch_semaphore_create(0);
        [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *c, NSError *e) {
            content = c;
            dispatch_semaphore_signal(s1);
        }];
        if (dispatch_semaphore_wait(s1, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC)) != 0 || !content) return NULL;
        @synchronized([NSApplication class]) {
            gSCContent = content;
            gSCAt = nowSec();
        }
    }
    SCDisplay *disp = nil;
    for (SCDisplay *x in content.displays)
        if (x.displayID == did) disp = x;
    if (!disp) return NULL;
    SCContentFilter *f = [[SCContentFilter alloc] initWithDisplay:disp excludingWindows:@[]];
    SCStreamConfiguration *cfg = [SCStreamConfiguration new];
    cfg.width = tw;
    cfg.height = th;
    cfg.showsCursor = NO;
    __block CGImageRef out = NULL;
    dispatch_semaphore_t s2 = dispatch_semaphore_create(0);
    [SCScreenshotManager captureImageWithFilter:f configuration:cfg completionHandler:^(CGImageRef img, NSError *e) {
        if (img) out = CGImageRetain(img);
        dispatch_semaphore_signal(s2);
    }];
    if (dispatch_semaphore_wait(s2, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC)) != 0) return NULL;
    return out;
}

int mac_shot(int maxW, int mon, unsigned char **out, int *ow, int *oh, double *l, double *t, double *sw, double *sh, double *cx, double *cy, int *idx, int *count) {
    CGPoint p = curPos();
    CGDirectDisplayID list[16];
    uint32_t n = 0;
    CGGetActiveDisplayList(16, list, &n);
    // sort screens left to right
    for (uint32_t a = 0; a < n; a++)
        for (uint32_t b = a + 1; b < n; b++)
            if (CGDisplayBounds(list[b]).origin.x < CGDisplayBounds(list[a]).origin.x) {
                CGDirectDisplayID tmp = list[a]; list[a] = list[b]; list[b] = tmp;
            }
    CGDirectDisplayID d = (mon >= 1 && mon <= (int)n) ? list[mon - 1] : displayAt(p);
    *count = (int)n;
    *idx = 0;
    for (uint32_t a = 0; a < n; a++)
        if (list[a] == d) *idx = (int)a + 1;
    CGRect r = CGDisplayBounds(d);
    *l = r.origin.x;
    *t = r.origin.y;
    *sw = r.size.width;
    *sh = r.size.height;
    *cx = p.x - r.origin.x;
    *cy = p.y - r.origin.y;
    if (!CGPreflightScreenCaptureAccess()) return -2;
    size_t pw = CGDisplayPixelsWide(d), ph = CGDisplayPixelsHigh(d);
    CGDisplayModeRef mode = CGDisplayCopyDisplayMode(d);
    if (mode) {
        pw = CGDisplayModeGetPixelWidth(mode);
        ph = CGDisplayModeGetPixelHeight(mode);
        CGDisplayModeRelease(mode);
    }
    if (pw == 0 || ph == 0) return -1;
    int tw = (int)pw > maxW ? maxW : (int)pw;
    int th = (int)((double)ph * tw / pw);
    if (th < 1) th = 1;
    CGImageRef img = NULL;
    if (@available(macOS 14.0, *)) img = sckCapture(d, tw, th);
    if (!img) img = CGDisplayCreateImage(d);
    if (!img) return -1;
    unsigned char *buf = malloc((size_t)tw * th * 4);
    if (!buf) {
        CGImageRelease(img);
        return -1;
    }
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(buf, tw, th, 8, tw * 4, cs, kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(cs);
    if (!ctx) {
        free(buf);
        CGImageRelease(img);
        return -1;
    }
    CGContextSetInterpolationQuality(ctx, kCGInterpolationMedium);
    CGContextDrawImage(ctx, CGRectMake(0, 0, tw, th), img);
    CGContextRelease(ctx);
    CGImageRelease(img);
    *out = buf;
    *ow = tw;
    *oh = th;
    return 0;
}

void mac_free(void *p) { free(p); }

int mac_ax_trusted(int prompt) {
    @autoreleasepool {
        NSDictionary *o = @{(__bridge id)kAXTrustedCheckOptionPrompt : @(prompt ? YES : NO)};
        return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)o) ? 1 : 0;
    }
}

int mac_screen_ok(void) { return CGPreflightScreenCaptureAccess() ? 1 : 0; }

void mac_screen_request(void) { CGRequestScreenCaptureAccess(); }

char *mac_front(void) {
    @autoreleasepool {
        NSRunningApplication *a = [[NSWorkspace sharedWorkspace] frontmostApplication];
        NSString *n = a.localizedName ?: @"";
        return strdup(n.UTF8String ?: "");
    }
}

char *mac_running(void) {
    @autoreleasepool {
        NSMutableString *s = [NSMutableString string];
        for (NSRunningApplication *a in [[NSWorkspace sharedWorkspace] runningApplications]) {
            if (a.activationPolicy != NSApplicationActivationPolicyRegular || a.terminated) continue;
            NSString *n = [[a.localizedName ?: @"" stringByReplacingOccurrencesOfString:@"\t" withString:@" "] stringByReplacingOccurrencesOfString:@"\n" withString:@" "];
            if ([n isEqualToString:@"Finder"]) continue;
            [s appendFormat:@"%d\t%@\n", (int)a.processIdentifier, n];
        }
        return strdup(s.UTF8String ?: "");
    }
}

void mac_activate(int pid) {
    @autoreleasepool {
        NSRunningApplication *a = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        if (!a) return;
        [a unhide];
        [a activateWithOptions:NSApplicationActivateAllWindows | NSApplicationActivateIgnoringOtherApps];
    }
}

void mac_appop(int pid, int op) {
    @autoreleasepool {
        NSRunningApplication *a = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        if (!a) return;
        if (op == 0) [a terminate];
        else if (op == 1) [a hide];
        else {
            [a unhide];
            [a activateWithOptions:NSApplicationActivateAllWindows | NSApplicationActivateIgnoringOtherApps];
        }
    }
}

void mac_stats(int *cpu, int *ram) {
    static uint64_t prevBusy = 0, prevTotal = 0;
    host_cpu_load_info_data_t info;
    mach_msg_type_number_t c = HOST_CPU_LOAD_INFO_COUNT;
    if (host_statistics(mach_host_self(), HOST_CPU_LOAD_INFO, (host_info_t)&info, &c) == KERN_SUCCESS) {
        uint64_t busy = (uint64_t)info.cpu_ticks[CPU_STATE_USER] + info.cpu_ticks[CPU_STATE_NICE] + info.cpu_ticks[CPU_STATE_SYSTEM];
        uint64_t total = busy + info.cpu_ticks[CPU_STATE_IDLE];
        if (prevTotal && total > prevTotal && busy >= prevBusy) *cpu = (int)((busy - prevBusy) * 100 / (total - prevTotal));
        prevBusy = busy;
        prevTotal = total;
    }
    vm_statistics64_data_t vm;
    mach_msg_type_number_t vc = HOST_VM_INFO64_COUNT;
    if (host_statistics64(mach_host_self(), HOST_VM_INFO64, (host_info64_t)&vm, &vc) == KERN_SUCCESS) {
        uint64_t mem = 0;
        size_t len = sizeof(mem);
        sysctlbyname("hw.memsize", &mem, &len, NULL, 0);
        vm_size_t ps = 0;
        host_page_size(mach_host_self(), &ps);
        uint64_t used = ((uint64_t)vm.internal_page_count - vm.purgeable_count + vm.wire_count + vm.compressor_page_count) * ps;
        if (mem) {
            int v = (int)(used * 100 / mem);
            *ram = v < 0 ? 0 : v > 100 ? 100 : v;
        }
    }
}

long mac_clip_count(void) {
    @autoreleasepool {
        return (long)[[NSPasteboard generalPasteboard] changeCount];
    }
}

// ---------------- settings window ----------------

@interface ARWin : NSObject <WKNavigationDelegate, WKUIDelegate, NSWindowDelegate, NSApplicationDelegate>
@end

static NSWindow *gWin;
static WKWebView *gWeb;
static ARWin *gWinDel;

static BOOL isLocal(NSURL *u) {
    return [u.host isEqualToString:@"127.0.0.1"] || [u.host isEqualToString:@"localhost"];
}

@implementation ARWin
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))h {
    NSURL *u = a.request.URL;
    if (u && ![u.scheme isEqualToString:@"about"] && !isLocal(u)) {
        [[NSWorkspace sharedWorkspace] openURL:u]; // outside links go to the normal browser
        h(WKNavigationActionPolicyCancel);
        return;
    }
    h(WKNavigationActionPolicyAllow);
}
- (WKWebView *)webView:(WKWebView *)w createWebViewWithConfiguration:(WKWebViewConfiguration *)c forNavigationAction:(WKNavigationAction *)a windowFeatures:(WKWindowFeatures *)f {
    if (a.request.URL) [[NSWorkspace sharedWorkspace] openURL:a.request.URL];
    return nil;
}
- (void)webView:(WKWebView *)w runOpenPanelWithParameters:(WKOpenPanelParameters *)p initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(NSArray<NSURL *> *))h {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = p.allowsMultipleSelection;
    panel.canChooseDirectories = NO;
    [panel beginWithCompletionHandler:^(NSModalResponse r) {
        h(r == NSModalResponseOK ? panel.URLs : nil);
    }];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)v {
    goShowUI();
    return YES;
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app {
    return NO;
}
@end

void mac_window_open(const char *curl) {
    NSString *s = [NSString stringWithUTF8String:curl];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!gWinDel) gWinDel = [ARWin new];
        if (!gWin) {
            NSRect r = NSMakeRect(0, 0, 1080, 840);
            gWin = [[NSWindow alloc] initWithContentRect:r
                                               styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                                 backing:NSBackingStoreBuffered
                                                   defer:NO];
            gWin.title = @"Aswany Remote";
            gWin.releasedWhenClosed = NO;
            gWin.minSize = NSMakeSize(560, 520);
            gWin.backgroundColor = [NSColor colorWithRed:0.078 green:0.067 blue:0.063 alpha:1];
            gWin.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
            WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
            gWeb = [[WKWebView alloc] initWithFrame:r configuration:cfg];
            gWeb.navigationDelegate = gWinDel;
            gWeb.UIDelegate = gWinDel;
            [gWeb setValue:@NO forKey:@"drawsBackground"];
            gWin.contentView = gWeb;
            [gWin center];
        }
        NSURL *want = [NSURL URLWithString:s];
        if (!gWeb.URL || ![gWeb.URL.path isEqualToString:want.path] || ![gWeb.URL.port isEqual:want.port]) [gWeb loadRequest:[NSURLRequest requestWithURL:want]];
        if (gWin.miniaturized) [gWin deminiaturize:nil];
        [NSApp activateIgnoringOtherApps:YES];
        [gWin makeKeyAndOrderFront:nil];
    });
}

// ---------------- control window: another computer's screen ----------------

@interface ARCtl : NSObject <NSWindowDelegate, WKScriptMessageHandler>
@property (strong) NSWindow *win;
@property (strong) WKWebView *web;
@end

static NSMutableArray<ARCtl *> *gCtls; // open windows stay alive here

@implementation ARCtl
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    if ([m.body isEqual:@"full"]) [self.win toggleFullScreen:nil];
    else if ([m.body isEqual:@"close"]) [self.win performClose:nil];
}
- (void)windowDidBecomeKey:(NSNotification *)n {
    [self.win makeFirstResponder:self.web];
}
- (void)windowWillClose:(NSNotification *)n {
    [self.web.configuration.userContentController removeScriptMessageHandlerForName:@"ar"];
    [self.web loadHTMLString:@"" baseURL:nil]; // ends the connection at once
    ARCtl *me = self;
    dispatch_async(dispatch_get_main_queue(), ^{ [gCtls removeObject:me]; });
}
@end

void mac_control_open(const char *curl, const char *ctitle) {
    NSString *s = [NSString stringWithUTF8String:curl];
    NSString *t = [NSString stringWithUTF8String:ctitle] ?: @"";
    dispatch_async(dispatch_get_main_queue(), ^{
        NSURL *want = s ? [NSURL URLWithString:s] : nil;
        if (!want) return;
        if (!gWinDel) gWinDel = [ARWin new];
        if (!gCtls) gCtls = [NSMutableArray new];
        ARCtl *c = [ARCtl new];
        NSRect r = NSMakeRect(0, 0, 1280, 846);
        NSWindow *w = [[NSWindow alloc] initWithContentRect:r
                                                  styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                                    backing:NSBackingStoreBuffered
                                                      defer:NO];
        w.title = [t stringByAppendingString:@" — Aswany Remote"];
        w.releasedWhenClosed = NO;
        w.minSize = NSMakeSize(640, 420);
        w.backgroundColor = NSColor.blackColor;
        w.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        w.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;
        w.delegate = c;
        WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
        [cfg.userContentController addScriptMessageHandler:c name:@"ar"];
        WKWebView *web = [[WKWebView alloc] initWithFrame:r configuration:cfg];
        web.navigationDelegate = gWinDel;
        web.UIDelegate = gWinDel;
        [web setValue:@NO forKey:@"drawsBackground"];
        w.contentView = web;
        c.win = w;
        c.web = web;
        [gCtls addObject:c];
        [web loadRequest:[NSURLRequest requestWithURL:want]];
        [w center];
        [NSApp activateIgnoringOtherApps:YES];
        [w makeKeyAndOrderFront:nil];
        [w makeFirstResponder:web];
    });
}

// ---------------- menu-bar icon ----------------

@interface ARTray : NSObject <NSMenuDelegate>
@end

static NSStatusItem *gItem;
static NSMenu *gMenu;
static ARTray *gTray;

static BOOL dockShown(void) { return ![[NSUserDefaults standardUserDefaults] boolForKey:@"ARHideDock"]; }
static void applyDock(void) {
    [NSApp setActivationPolicy:dockShown() ? NSApplicationActivationPolicyRegular : NSApplicationActivationPolicyAccessory];
}

@implementation ARTray
- (void)clicked:(NSMenuItem *)it {
    if (it.tag == 7) {
        [[NSUserDefaults standardUserDefaults] setBool:dockShown() forKey:@"ARHideDock"];
        applyDock();
        if (gWin.visible) { [NSApp activateIgnoringOtherApps:YES]; [gWin makeKeyAndOrderFront:nil]; }
        return;
    }
    goTrayClick((int)it.tag);
}
- (void)iconClicked:(id)sender {
    NSEvent *e = NSApp.currentEvent;
    BOOL menu = e.type == NSEventTypeRightMouseUp || e.type == NSEventTypeRightMouseDown || (e.modifierFlags & NSEventModifierFlagControl);
    if (menu) {
        gItem.menu = gMenu;
        [gItem.button performClick:nil];
        gItem.menu = nil;
    } else {
        goShowUI();
    }
}
- (void)menuNeedsUpdate:(NSMenu *)m {
    char *s = goTrayStatus();
    if (s) {
        [m itemWithTag:100].title = [NSString stringWithUTF8String:s] ?: @"Aswany Remote";
        free(s);
    }
    int f = goTrayFlags();
    [m itemWithTag:4].hidden = !(f & 1);
    [m itemWithTag:2].state = (f & 2) ? NSControlStateValueOn : NSControlStateValueOff;
    [m itemWithTag:6].hidden = !(f & 4);
    [m itemWithTag:7].state = dockShown() ? NSControlStateValueOn : NSControlStateValueOff;
}
@end

static void addItem(NSString *title, int tag) {
    NSMenuItem *it = [[NSMenuItem alloc] initWithTitle:title action:@selector(clicked:) keyEquivalent:@""];
    it.target = gTray;
    it.tag = tag;
    [gMenu addItem:it];
}

void mac_tray_run(const void *icon, int iconLen) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        applyDock();
        gTray = [ARTray new];
        if (!gWinDel) gWinDel = [ARWin new];
        NSApp.delegate = gWinDel;
        gItem = [[NSStatusBar systemStatusBar] statusItemWithLength:NSSquareStatusItemLength];
        NSImage *img = [[NSImage alloc] initWithData:[NSData dataWithBytes:icon length:iconLen]];
        if (img) {
            img.size = NSMakeSize(18, 18);
            img.template = YES;
            gItem.button.image = img;
        } else {
            gItem.button.title = @"AR";
        }
        gItem.button.toolTip = @"Aswany Remote — كليك يفتح البرنامج، كليك يمين للقائمة";
        gItem.button.target = gTray;
        gItem.button.action = @selector(iconClicked:);
        [gItem.button sendActionOn:NSEventMaskLeftMouseUp | NSEventMaskRightMouseUp];
        gMenu = [NSMenu new];
        gMenu.autoenablesItems = NO;
        gMenu.delegate = gTray;
        NSMenuItem *st = [[NSMenuItem alloc] initWithTitle:@"Aswany Remote" action:nil keyEquivalent:@""];
        st.tag = 100;
        st.enabled = NO;
        [gMenu addItem:st];
        [gMenu addItem:[NSMenuItem separatorItem]];
        addItem(@"افتح Aswany Remote", 1);
        addItem(@"اسمح بالتحكم في الماوس والكيبورد…", 6);
        addItem(@"الملفات اللي جت من الموبايل", 3);
        addItem(@"يشتغل مع تشغيل الماك", 2);
        addItem(@"يظهر في الـ Dock", 7);
        addItem(@"تحديث جديد — ثبّته دلوقتي", 4);
        addItem(@"شيك على تحديث…", 8);
        addItem(@"صفحة التحميل (تطبيق الموبايل)", 5);
        [gMenu addItem:[NSMenuItem separatorItem]];
        addItem(@"إعادة تشغيل البرنامج", 10);
        addItem(@"خروج", 9);
        // Main menu (shown when the app is in the Dock): Quit, plus Edit so copy/paste work in the window.
        NSMenu *bar = [NSMenu new];
        NSMenuItem *appI = [NSMenuItem new]; [bar addItem:appI];
        NSMenu *appM = [[NSMenu alloc] initWithTitle:@"Aswany Remote"];
        [appM addItemWithTitle:@"إخفاء Aswany Remote" action:@selector(hide:) keyEquivalent:@"h"];
        [appM addItem:[NSMenuItem separatorItem]];
        NSMenuItem *q = [[NSMenuItem alloc] initWithTitle:@"خروج من Aswany Remote" action:@selector(clicked:) keyEquivalent:@"q"];
        q.target = gTray; q.tag = 9; [appM addItem:q];
        appI.submenu = appM;
        NSMenuItem *editI = [NSMenuItem new]; [bar addItem:editI];
        NSMenu *editM = [[NSMenu alloc] initWithTitle:@"تعديل"];
        [editM addItemWithTitle:@"تراجع" action:@selector(undo:) keyEquivalent:@"z"];
        [editM addItemWithTitle:@"إعادة" action:@selector(redo:) keyEquivalent:@"Z"];
        [editM addItem:[NSMenuItem separatorItem]];
        [editM addItemWithTitle:@"قص" action:@selector(cut:) keyEquivalent:@"x"];
        [editM addItemWithTitle:@"نسخ" action:@selector(copy:) keyEquivalent:@"c"];
        [editM addItemWithTitle:@"لصق" action:@selector(paste:) keyEquivalent:@"v"];
        [editM addItemWithTitle:@"تحديد الكل" action:@selector(selectAll:) keyEquivalent:@"a"];
        editI.submenu = editM;
        NSMenuItem *winI = [NSMenuItem new]; [bar addItem:winI];
        NSMenu *winM = [[NSMenu alloc] initWithTitle:@"نافذة"];
        [winM addItemWithTitle:@"قفل النافذة" action:@selector(performClose:) keyEquivalent:@"w"];
        [winM addItemWithTitle:@"تصغير" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
        winI.submenu = winM;
        NSApp.mainMenu = bar;
        [NSApp run];
    }
}
