// Shortcut decks. The phone switches deck by the program (or page title) in front on the computer.
// Each deck is split into sections. A section: t = title, b = buttons, big = large buttons,
// ltr = keep left-to-right order (media and direction controls are never mirrored).
// Button: n = label, i = icon, k = key combo (Windows names; the app maps them for Mac), m = Mac override.
// smart = labels of the buttons shown in the quick strip above the touchpad (in that order, left to right).
// jog: each mode has ccw / cw combos (or s = scroll amount).
window.DECKS = [
  { id: 'general', name: 'عام', color: '#5B8DEF', icon: 'layout-grid', match: [],
    smart: ['نسخ', 'لصق', 'تراجع', 'تبديل البرامج'],
    jog: [ { n: 'سكرول', s: 120 }, { n: 'صوت', ccw: ['voldown'], cw: ['volup'] }, { n: 'زووم', ccw: ['ctrl', '-'], cw: ['ctrl', '='] }, { n: 'تراجع وإعادة', ccw: ['ctrl', 'z'], cw: ['ctrl', 'y'] } ],
    sections: [
      { t: 'التحرير', big: true, b: [ { n: 'نسخ', i: 'copy', k: ['ctrl', 'c'] }, { n: 'لصق', i: 'clipboard-paste', k: ['ctrl', 'v'] }, { n: 'قص', i: 'scissors', k: ['ctrl', 'x'] }, { n: 'تحديد الكل', i: 'text-select', k: ['ctrl', 'a'] } ] },
      { t: 'رجوع وحفظ', b: [ { n: 'تراجع', i: 'undo-2', k: ['ctrl', 'z'] }, { n: 'إعادة', i: 'redo-2', k: ['ctrl', 'y'] }, { n: 'حفظ', i: 'save', k: ['ctrl', 's'] }, { n: 'بحث', i: 'search', k: ['ctrl', 'f'] } ] },
      { t: 'النوافذ', ltr: true, b: [ { n: 'شمال', i: 'panel-left', k: ['win', 'left'] }, { n: 'تكبير', i: 'maximize-2', k: ['win', 'up'] }, { n: 'يمين', i: 'panel-right', k: ['win', 'right'] }, { n: 'قفل النافذة', i: 'square-x', k: ['alt', 'f4'] } ] },
      { t: 'التنقل', b: [ { n: 'تبديل البرامج', i: 'layers', k: ['alt', 'tab'] }, { n: 'كل النوافذ', i: 'layout-grid', k: ['win', 'tab'] }, { n: 'سطح المكتب', i: 'monitor', k: ['win', 'd'] }, { n: 'الملفات', i: 'folder-open', k: ['win', 'e'] } ] },
      { t: 'أدوات', b: [ { n: 'لقطة شاشة', i: 'scan', k: ['win', 'shift', 's'] }, { n: 'سجل النسخ', i: 'clipboard-list', k: ['win', 'v'] }, { n: 'إيموجي', i: 'smile', k: ['win', '.'] }, { n: 'مدير المهام', i: 'activity', k: ['ctrl', 'shift', 'esc'] } ] },
    ] },
  { id: 'yt', name: 'YouTube', color: '#FF4E45', icon: 'play', match: [], title: ['youtube'],
    smart: ['-10 ث', 'تشغيل / إيقاف', '+10 ث', 'ملء الشاشة'],
    jog: [ { n: 'تقديم 5 ث', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['down'], cw: ['up'] }, { n: 'تقديم 10 ث', ccw: ['j'], cw: ['l'] }, { n: 'السرعة', ccw: ['shift', ','], cw: ['shift', '.'] } ],
    sections: [
      { t: 'التشغيل', big: true, ltr: true, b: [ { n: '-10 ث', i: 'back10', k: ['j'] }, { n: 'تشغيل / إيقاف', i: 'playpause', k: ['k'] }, { n: '+10 ث', i: 'fwd10', k: ['l'] } ] },
      { t: 'الفيديوهات', ltr: true, b: [ { n: 'السابق', i: 'skip-back', k: ['shift', 'p'] }, { n: 'من الأول', i: 'list-start', k: ['0'] }, { n: 'النص', i: 'circle-dot', k: ['5'] }, { n: 'التالي', i: 'skip-forward', k: ['shift', 'n'] } ] },
      { t: 'العرض', b: [ { n: 'ملء الشاشة', i: 'maximize', k: ['f'] }, { n: 'وضع المسرح', i: 'rectangle-horizontal', k: ['t'] }, { n: 'مشغل صغير', i: 'picture-in-picture-2', k: ['i'] }, { n: 'ترجمة', i: 'captions', k: ['c'] } ] },
      { t: 'الصوت والسرعة', ltr: true, b: [ { n: 'أبطأ', i: 'turtle', k: ['shift', ','] }, { n: 'كتم', i: 'volume-x', k: ['m'] }, { n: 'أسرع', i: 'rabbit', k: ['shift', '.'] } ] },
      { t: 'أخرى', b: [ { n: 'بحث', i: 'search', k: ['/'] }, { n: 'خروج', i: 'log-out', k: ['esc'] } ] },
    ] },
  { id: 'netflix', name: 'Netflix', color: '#E50914', icon: 'clapperboard', match: [], title: ['netflix'],
    smart: ['-10 ث', 'تشغيل / إيقاف', '+10 ث', 'تخطي المقدمة'],
    jog: [ { n: 'تقديم 10 ث', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['down'], cw: ['up'] } ],
    sections: [
      { t: 'التشغيل', big: true, ltr: true, b: [ { n: '-10 ث', i: 'back10', k: ['left'] }, { n: 'تشغيل / إيقاف', i: 'playpause', k: ['space'] }, { n: '+10 ث', i: 'fwd10', k: ['right'] } ] },
      { t: 'العرض', b: [ { n: 'ملء الشاشة', i: 'maximize', k: ['f'] }, { n: 'تخطي المقدمة', i: 'chevrons-right', k: ['s'] }, { n: 'اختيار', i: 'circle-check', k: ['enter'] }, { n: 'خروج', i: 'log-out', k: ['esc'] } ] },
      { t: 'الصوت', ltr: true, b: [ { n: 'وطّي', i: 'volume-1', k: ['down'] }, { n: 'كتم', i: 'volume-x', k: ['m'] }, { n: 'علّي', i: 'volume-2', k: ['up'] } ] },
    ] },
  { id: 'spotify', name: 'Spotify', color: '#1ED760', icon: 'music', match: ['spotify'],
    smart: ['السابق', 'تشغيل / إيقاف', 'التالي', 'عجبتني'],
    jog: [ { n: 'صوت', ccw: ['ctrl', 'down'], cw: ['ctrl', 'up'] }, { n: 'الأغاني', ccw: ['ctrl', 'left'], cw: ['ctrl', 'right'] }, { n: 'تقديم', ccw: ['shift', 'left'], cw: ['shift', 'right'] } ],
    sections: [
      { t: 'التشغيل', big: true, ltr: true, b: [ { n: 'السابق', i: 'skip-back', k: ['ctrl', 'left'] }, { n: 'تشغيل / إيقاف', i: 'playpause', k: ['space'] }, { n: 'التالي', i: 'skip-forward', k: ['ctrl', 'right'] } ] },
      { t: 'الصوت', ltr: true, b: [ { n: 'وطّي', i: 'volume-1', k: ['ctrl', 'down'] }, { n: 'كتم', i: 'volume-x', k: ['mute'] }, { n: 'علّي', i: 'volume-2', k: ['ctrl', 'up'] } ] },
      { t: 'القايمة', b: [ { n: 'عجبتني', i: 'heart', k: ['alt', 'shift', 'b'] }, { n: 'عشوائي', i: 'shuffle', k: ['ctrl', 's'] }, { n: 'تكرار', i: 'repeat', k: ['ctrl', 'r'] }, { n: 'بحث', i: 'search', k: ['ctrl', 'k'] } ] },
    ] },
  { id: 'web', name: 'المتصفح', color: '#34C27B', icon: 'globe', match: ['chrome', 'msedge', 'microsoft edge', 'firefox', 'brave', 'opera', 'vivaldi', 'safari'],
    smart: ['رجوع', 'تحديث', 'قدام', 'تاب جديد'],
    jog: [ { n: 'سكرول', s: 120 }, { n: 'التابات', ccw: ['ctrl', 'shift', 'tab'], cw: ['ctrl', 'tab'] }, { n: 'زووم', ccw: ['ctrl', '-'], cw: ['ctrl', '='] }, { n: 'صوت', ccw: ['voldown'], cw: ['volup'] } ],
    sections: [
      { t: 'التنقل', big: true, ltr: true, b: [ { n: 'رجوع', i: 'arrow-left', k: ['alt', 'left'], m: ['cmd', '['] }, { n: 'تحديث', i: 'refresh-cw', k: ['f5'], m: ['cmd', 'r'] }, { n: 'قدام', i: 'arrow-right', k: ['alt', 'right'], m: ['cmd', ']'] } ] },
      { t: 'التابات', ltr: true, b: [ { n: 'اللي قبله', i: 'chevron-left', k: ['ctrl', 'shift', 'tab'] }, { n: 'تاب جديد', i: 'plus', k: ['ctrl', 't'] }, { n: 'قفل التاب', i: 'x', k: ['ctrl', 'w'] }, { n: 'اللي بعده', i: 'chevron-right', k: ['ctrl', 'tab'] } ] },
      { t: 'الصفحة', b: [ { n: 'لفوق خالص', i: 'arrow-up-to-line', k: ['home'] }, { n: 'لتحت خالص', i: 'arrow-down-to-line', k: ['end'] }, { n: 'بحث في الصفحة', i: 'search', k: ['ctrl', 'f'] }, { n: 'العنوان', i: 'link', k: ['ctrl', 'l'] } ] },
      { t: 'العرض', ltr: true, b: [ { n: 'تصغير', i: 'zoom-out', k: ['ctrl', '-'] }, { n: 'حجم عادي', i: 'scan-search', k: ['ctrl', '0'] }, { n: 'تكبير', i: 'zoom-in', k: ['ctrl', '='] }, { n: 'ملء الشاشة', i: 'maximize', k: ['f11'], m: ['ctrl', 'cmd', 'f'] } ] },
      { t: 'أخرى', b: [ { n: 'رجّع التاب', i: 'archive-restore', k: ['ctrl', 'shift', 't'] }, { n: 'تحميلات', i: 'download', k: ['ctrl', 'j'], m: ['cmd', 'alt', 'l'] }, { n: 'السجل', i: 'history', k: ['ctrl', 'h'], m: ['cmd', 'y'] }, { n: 'متخفي', i: 'eye-off', k: ['ctrl', 'shift', 'n'] } ] },
    ] },
  { id: 'ppt', name: 'العروض', color: '#E8683A', icon: 'presentation', match: ['powerpnt', 'powerpoint', 'keynote'],
    smart: ['السابق', 'التالي', 'ابدأ العرض', 'إنهاء'],
    jog: [ { n: 'السلايدات', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['voldown'], cw: ['volup'] } ],
    sections: [
      { t: 'السلايدات', big: true, ltr: true, b: [ { n: 'السابق', i: 'chevron-left', k: ['left'] }, { n: 'التالي', i: 'chevron-right', k: ['right'] } ] },
      { t: 'العرض', b: [ { n: 'ابدأ العرض', i: 'presentation', k: ['f5'], m: ['cmd', 'shift', 'enter'] }, { n: 'من السلايد دي', i: 'play', k: ['shift', 'f5'], m: ['cmd', 'enter'] }, { n: 'إنهاء', i: 'square-x', k: ['esc'] } ] },
      { t: 'الشاشة', b: [ { n: 'شاشة سودا', i: 'moon', k: ['b'] }, { n: 'شاشة بيضا', i: 'sun', k: ['w'] } ] },
      { t: 'الرسم', b: [ { n: 'ليزر', i: 'crosshair', k: ['ctrl', 'l'] }, { n: 'قلم', i: 'pen-line', k: ['ctrl', 'p'] }, { n: 'امسح الرسم', i: 'eraser', k: ['e'] } ] },
      { t: 'انتقل', ltr: true, b: [ { n: 'أول سلايد', i: 'skip-back', k: ['home'] }, { n: 'آخر سلايد', i: 'skip-forward', k: ['end'] } ] },
    ] },
  { id: 'vlc', name: 'مشغل الفيديو', color: '#F5A524', icon: 'film', match: ['vlc', 'mpc-', 'potplayer', 'wmplayer', 'mpv', 'kmplayer', 'iina', 'quicktime'],
    smart: ['-10 ث', 'تشغيل / إيقاف', '+10 ث', 'ملء الشاشة'],
    jog: [ { n: 'تقديم', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['down'], cw: ['up'] }, { n: 'تقديم سريع', ccw: ['ctrl', 'left'], cw: ['ctrl', 'right'] } ],
    sections: [
      { t: 'التشغيل', big: true, ltr: true, b: [ { n: '-10 ث', i: 'back10', k: ['left'] }, { n: 'تشغيل / إيقاف', i: 'playpause', k: ['space'] }, { n: '+10 ث', i: 'fwd10', k: ['right'] } ] },
      { t: 'الملفات', ltr: true, b: [ { n: 'السابق', i: 'skip-back', k: ['p'] }, { n: 'إيقاف', i: 'square', k: ['s'] }, { n: 'التالي', i: 'skip-forward', k: ['n'] } ] },
      { t: 'السرعة', ltr: true, b: [ { n: 'أبطأ', i: 'turtle', k: ['['] }, { n: 'عادية', i: 'gauge', k: ['='] }, { n: 'أسرع', i: 'rabbit', k: [']'] } ] },
      { t: 'الصوت والترجمة', b: [ { n: 'كتم', i: 'volume-x', k: ['m'] }, { n: 'ترجمة', i: 'captions', k: ['v'] }, { n: 'صوت تاني', i: 'audio-lines', k: ['b'] } ] },
      { t: 'العرض', b: [ { n: 'ملء الشاشة', i: 'maximize', k: ['f'] }, { n: 'خروج', i: 'log-out', k: ['esc'] } ] },
    ] },
];
// Flat list of buttons, for code that does not care about sections.
DECKS.forEach(d => { d.btns = d.sections.flatMap(s => s.b); });
