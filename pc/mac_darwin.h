#ifndef ASWANY_MAC_H
#define ASWANY_MAC_H

void mac_cursor(double *x, double *y);
void mac_display(double x, double y, double *l, double *t, double *w, double *h);
void mac_move(double dx, double dy);
void mac_moveto(double x, double y);
void mac_button(int b, int down);
void mac_scroll(int dx, int dy);
void mac_key(int kc, int down);
void mac_text(const char *s);
void mac_media(int key);
int mac_shot(int maxW, int mon, unsigned char **out, int *ow, int *oh, double *l, double *t, double *sw, double *sh, double *cx, double *cy, int *idx, int *count);
void mac_free(void *p);
int mac_ax_trusted(int prompt);
int mac_screen_ok(void);
void mac_screen_request(void);
char *mac_front(void);
char *mac_running(void);
void mac_activate(int pid);
void mac_appop(int pid, int op);
void mac_stats(int *cpu, int *ram);
void mac_tray_run(const void *icon, int iconLen);
void mac_window_open(const char *url);
void mac_control_open(const char *url, const char *title);
long mac_clip_count(void);

#endif
