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
  { id: 'yt', name: 'YouTube', short: 'YT', color: '#FF4E45', match: [], title: ['youtube'],
    jog: [ { n: 'تقديم 5ث', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['down'], cw: ['up'] }, { n: 'تقديم 10ث', ccw: ['j'], cw: ['l'] }, { n: 'السرعة', ccw: ['shift', ','], cw: ['shift', '.'] } ],
    btns: [
      { n: 'تشغيل / إيقاف', k: ['k'] }, { n: '-10 ث', k: ['j'] }, { n: '+10 ث', k: ['l'] }, { n: 'ملء الشاشة', k: ['f'] },
      { n: 'كتم', k: ['m'] }, { n: 'ترجمة', k: ['c'] }, { n: 'وضع المسرح', k: ['t'] }, { n: 'مشغل صغير', k: ['i'] },
      { n: 'الفيديو التالي', k: ['shift', 'n'] }, { n: 'الفيديو السابق', k: ['shift', 'p'] }, { n: 'أسرع', k: ['shift', '.'] }, { n: 'أبطأ', k: ['shift', ','] },
      { n: 'من الأول', k: ['0'] }, { n: 'النص', k: ['5'] }, { n: 'بحث', k: ['/'] }, { n: 'خروج', k: ['esc'] },
    ] },
  { id: 'netflix', name: 'Netflix', short: 'N', color: '#E50914', match: [], title: ['netflix'],
    jog: [ { n: 'تقديم 10ث', ccw: ['left'], cw: ['right'] }, { n: 'صوت', ccw: ['down'], cw: ['up'] } ],
    btns: [
      { n: 'تشغيل / إيقاف', k: ['space'] }, { n: '-10 ث', k: ['left'] }, { n: '+10 ث', k: ['right'] }, { n: 'ملء الشاشة', k: ['f'] },
      { n: 'كتم', k: ['m'] }, { n: 'تخطي المقدمة', k: ['s'] }, { n: 'علّي', k: ['up'] }, { n: 'وطّي', k: ['down'] },
      { n: 'اختيار', k: ['enter'] }, { n: 'خروج', k: ['esc'] },
    ] },
  { id: 'spotify', name: 'Spotify', short: 'Sp', color: '#1ED760', match: ['spotify'],
    jog: [ { n: 'صوت', ccw: ['ctrl', 'down'], cw: ['ctrl', 'up'] }, { n: 'أغاني', ccw: ['ctrl', 'left'], cw: ['ctrl', 'right'] }, { n: 'تقديم', ccw: ['shift', 'left'], cw: ['shift', 'right'] } ],
    btns: [
      { n: 'تشغيل / إيقاف', k: ['space'] }, { n: 'التالي', k: ['ctrl', 'right'] }, { n: 'السابق', k: ['ctrl', 'left'] }, { n: 'بحث', k: ['ctrl', 'k'] },
      { n: 'علّي', k: ['ctrl', 'up'] }, { n: 'وطّي', k: ['ctrl', 'down'] }, { n: 'عشوائي', k: ['ctrl', 's'] }, { n: 'تكرار', k: ['ctrl', 'r'] },
      { n: 'عجبتني', k: ['alt', 'shift', 'b'] }, { n: 'كتم', k: ['mute'] },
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
