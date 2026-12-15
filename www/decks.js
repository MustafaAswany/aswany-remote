// Shortcut decks. The phone switches deck automatically by the program that is in front on the PC.
// btn: n = label, k = key combo. jog: each mode has ccw / cw combos (or s = scroll amount).
window.DECKS = [
  { id: 'general', name: 'عام', short: 'Win', color: '#5B8DEF', match: [],
    jog: [ { n: 'سكرول', s: 120 }, { n: 'صوت', ccw: ['voldown'], cw: ['volup'] }, { n: 'زووم', ccw: ['ctrl', '-'], cw: ['ctrl', '='] }, { n: 'تراجع', ccw: ['ctrl', 'z'], cw: ['ctrl', 'y'] } ],
    btns: [
      { n: 'نسخ', k: ['ctrl', 'c'] }, { n: 'لصق', k: ['ctrl', 'v'] }, { n: 'قص', k: ['ctrl', 'x'] }, { n: 'تراجع', k: ['ctrl', 'z'] },
      { n: 'إعادة', k: ['ctrl', 'y'] }, { n: 'تحديد الكل', k: ['ctrl', 'a'] }, { n: 'حفظ', k: ['ctrl', 's'] }, { n: 'بحث', k: ['ctrl', 'f'] },
      { n: 'تبديل البرامج', k: ['alt', 'tab'] }, { n: 'سطح المكتب', k: ['win', 'd'] }, { n: 'كل النوافذ', k: ['win', 'tab'] }, { n: 'لقطة شاشة', k: ['win', 'shift', 's'] },
      { n: 'الملفات', k: ['win', 'e'] }, { n: 'سجل النسخ', k: ['win', 'v'] }, { n: 'إيموجي', k: ['win', '.'] }, { n: 'قفل النافذة', k: ['alt', 'f4'] },
      { n: 'نافذة يمين', k: ['win', 'right'] }, { n: 'نافذة شمال', k: ['win', 'left'] }, { n: 'تكبير', k: ['win', 'up'] }, { n: 'مدير المهام', k: ['ctrl', 'shift', 'esc'] },
    ] },
  { id: 'web', name: 'المتصفح', short: 'Web', color: '#34C27B', match: ['chrome', 'msedge', 'microsoft edge', 'firefox', 'brave', 'opera', 'vivaldi', 'safari'],
    jog: [ { n: 'سكرول', s: 120 }, { n: 'تابات', ccw: ['ctrl', 'shift', 'tab'], cw: ['ctrl', 'tab'] }, { n: 'يوتيوب 5ث', ccw: ['left'], cw: ['right'] }, { n: 'زووم', ccw: ['ctrl', '-'], cw: ['ctrl', '='] }, { n: 'صوت', ccw: ['voldown'], cw: ['volup'] } ],
    btns: [
      { n: 'تاب جديد', k: ['ctrl', 't'] }, { n: 'قفل التاب', k: ['ctrl', 'w'] }, { n: 'رجّع التاب', k: ['ctrl', 'shift', 't'] }, { n: 'تحديث', k: ['f5'], m: ['cmd', 'r'] },
      { n: 'رجوع', k: ['alt', 'left'] }, { n: 'قدام', k: ['alt', 'right'] }, { n: 'العنوان', k: ['ctrl', 'l'] }, { n: 'بحث', k: ['ctrl', 'f'] },
      { n: 'التاب اللي بعده', k: ['ctrl', 'tab'] }, { n: 'التاب اللي قبله', k: ['ctrl', 'shift', 'tab'] }, { n: 'ملء الشاشة', k: ['f11'], m: ['ctrl', 'cmd', 'f'] }, { n: 'تحميلات', k: ['ctrl', 'j'], m: ['cmd', 'alt', 'l'] },
      { n: 'يوتيوب: تشغيل', k: ['k'] }, { n: 'يوتيوب: -10', k: ['j'] }, { n: 'يوتيوب: +10', k: ['l'] }, { n: 'يوتيوب: شاشة', k: ['f'] },
      { n: 'يوتيوب: كتم', k: ['m'] }, { n: 'يوتيوب: ترجمة', k: ['c'] }, { n: 'يوتيوب: التالي', k: ['shift', 'n'] }, { n: 'يوتيوب: مسرح', k: ['t'] },
      { n: 'متخفي', k: ['ctrl', 'shift', 'n'] }, { n: 'السجل', k: ['ctrl', 'h'], m: ['cmd', 'y'] }, { n: 'لفوق خالص', k: ['home'] }, { n: 'لتحت خالص', k: ['end'] },
    ] },
  { id: 'ppt', name: 'PowerPoint', short: 'Ppt', color: '#E8683A', match: ['powerpnt', 'powerpoint', 'keynote'],
    jog: [ { n: 'سلايدات', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['voldown'], cw: ['volup'] } ],
    btns: [
      { n: 'ابدأ العرض', k: ['f5'], m: ['cmd', 'shift', 'enter'] }, { n: 'من السلايد دي', k: ['shift', 'f5'], m: ['cmd', 'enter'] }, { n: 'السابق', k: ['left'] }, { n: 'التالي', k: ['right'] },
      { n: 'إنهاء', k: ['esc'] }, { n: 'شاشة سودا', k: ['b'] }, { n: 'شاشة بيضا', k: ['w'] }, { n: 'ليزر', k: ['ctrl', 'l'] },
      { n: 'قلم', k: ['ctrl', 'p'] }, { n: 'امسح الرسم', k: ['e'] }, { n: 'أول سلايد', k: ['home'] }, { n: 'آخر سلايد', k: ['end'] },
    ] },
  { id: 'vlc', name: 'مشغل الفيديو', short: 'Vid', color: '#F5A524', match: ['vlc', 'mpc-', 'potplayer', 'wmplayer', 'mpv', 'kmplayer', 'iina', 'quicktime'],
    jog: [ { n: 'تقديم', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['down'], cw: ['up'] }, { n: 'تقديم سريع', ccw: ['ctrl', 'left'], cw: ['ctrl', 'right'] } ],
    btns: [
      { n: 'تشغيل', k: ['space'] }, { n: 'ملء الشاشة', k: ['f'] }, { n: 'كتم', k: ['m'] }, { n: 'إيقاف', k: ['s'] },
      { n: 'التالي', k: ['n'] }, { n: 'السابق', k: ['p'] }, { n: 'ترجمة', k: ['v'] }, { n: 'صوت تاني', k: ['b'] },
      { n: 'أسرع', k: [']'] }, { n: 'أبطأ', k: ['['] }, { n: 'سرعة عادية', k: ['='] }, { n: 'خروج', k: ['esc'] },
    ] },
];
