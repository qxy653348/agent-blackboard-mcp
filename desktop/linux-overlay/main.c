#define _GNU_SOURCE
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/un.h>
#include <unistd.h>

#include <gdk/gdk.h>
#include <gtk/gtk.h>
#include <jsc/jsc.h>
#include <webkit2/webkit2.h>

#ifdef GDK_WINDOWING_X11
#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/keysym.h>
#include <gdk/gdkx.h>
#endif

#define PET_SIZE 44
#define MIN_EXPANDED_WIDTH 280
#define MIN_EXPANDED_HEIGHT 240

typedef struct {
  double left;
  double top;
  double width;
  double height;
  bool always_on_top;
  double opacity;
  bool collapsed;
  char theme[16];
  bool hotkey_enabled;
  char hotkey[96];
  int schema_version;
} OverlayConfig;

typedef struct {
  char *url;
  char data_dir[1024];
  int start_collapsed_override; /* -1 = unset, 0 = false, 1 = true */
  char ipc_verb[16];
  bool companion_mode;
  bool has_anchor;
  double anchor_x;
  double anchor_y;
  bool quit_existing;
} LaunchArgs;

typedef struct {
  GtkWidget *window;
  WebKitWebView *webview;
  char config_path[1200];
  char current_url[2048];
  OverlayConfig config;

  int expanded_width;
  int expanded_height;
  bool suppress_geometry_save;
  bool webview_ready;
  bool hidden_by_host_switch;
  bool companion_mode;
  bool hotkey_registered;
  bool is_recording_hotkey;

  guint save_timer_id;
  guint follow_timer_id;
  gint64 hotkey_grace_until_us;

  int ipc_listen_fd;
  char socket_path[96];

#ifdef GDK_WINDOWING_X11
  bool is_x11;
  int grabbed_keycode;
  unsigned int grabbed_mods;
  Window prev_active_xid;
#endif
} OverlayApp;

static double clamp_double(double v, double lo, double hi) {
  if (hi < lo) return lo;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

static int clamp_int(int v, int lo, int hi) {
  if (hi < lo) return lo;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

/* ---------------- Minimal Flat JSON Helpers (Zero Extra Dependencies) ---------------- */

static const char *json_find_key_value(const char *json, const char *key) {
  if (!json || !key) return NULL;
  char pattern[128];
  snprintf(pattern, sizeof(pattern), "\"%s\"", key);
  const char *p = json;
  size_t pat_len = strlen(pattern);

  while ((p = strstr(p, pattern)) != NULL) {
    const char *after = p + pat_len;
    while (*after && isspace((unsigned char)*after)) after++;
    if (*after == ':') {
      after++;
      while (*after && isspace((unsigned char)*after)) after++;
      return after;
    }
    p += pat_len;
  }
  return NULL;
}

static bool json_get_string(const char *json, const char *key, char *out, size_t out_size) {
  const char *v = json_find_key_value(json, key);
  if (!v || *v != '"' || out_size == 0) return false;
  v++;
  size_t i = 0;
  while (*v && *v != '"' && i + 1 < out_size) {
    if (*v == '\\' && *(v + 1)) {
      v++;
      switch (*v) {
        case 'n': out[i++] = '\n'; break;
        case 'r': out[i++] = '\r'; break;
        case 't': out[i++] = '\t'; break;
        default: out[i++] = *v; break;
      }
    } else {
      out[i++] = *v;
    }
    v++;
  }
  out[i] = '\0';
  return true;
}

static bool json_get_bool(const char *json, const char *key, bool *out) {
  const char *v = json_find_key_value(json, key);
  if (!v) return false;
  if (strncmp(v, "true", 4) == 0) {
    *out = true;
    return true;
  }
  if (strncmp(v, "false", 5) == 0) {
    *out = false;
    return true;
  }
  return false;
}

static bool json_get_double(const char *json, const char *key, double *out) {
  const char *v = json_find_key_value(json, key);
  if (!v) return false;
  if (*v != '-' && *v != '+' && !isdigit((unsigned char)*v)) return false;
  char *endptr = NULL;
  double val = strtod(v, &endptr);
  if (endptr == v || isnan(val) || isinf(val)) return false;
  *out = val;
  return true;
}

static void json_escape_string(const char *src, char *dst, size_t dst_size) {
  if (dst_size == 0) return;
  size_t j = 0;
  for (size_t i = 0; src && src[i] && j + 2 < dst_size; i++) {
    unsigned char c = (unsigned char)src[i];
    if (c == '"' || c == '\\') {
      if (j + 3 >= dst_size) break;
      dst[j++] = '\\';
      dst[j++] = (char)c;
    } else if (c >= 0x20) {
      dst[j++] = (char)c;
    }
  }
  dst[j] = '\0';
}

/* ---------------- Configuration Persistence ---------------- */

static void init_default_config(OverlayConfig *cfg) {
  memset(cfg, 0, sizeof(*cfg));
  cfg->left = -1;
  cfg->top = -1;
  cfg->width = 360;
  cfg->height = 520;
  cfg->always_on_top = false;
  cfg->opacity = 0.96;
  cfg->collapsed = true;
  cfg->theme[0] = '\0';
  cfg->hotkey_enabled = true;
  snprintf(cfg->hotkey, sizeof(cfg->hotkey), "Ctrl+Alt+Shift+B");
  cfg->schema_version = 2;
}

static void load_config(const char *path, OverlayConfig *cfg) {
  init_default_config(cfg);
  gchar *contents = NULL;
  if (!g_file_get_contents(path, &contents, NULL, NULL) || !contents) {
    return;
  }

  double schema_ver = 0;
  if (!json_get_double(contents, "schemaVersion", &schema_ver) || (int)schema_ver < 2) {
    g_free(contents);
    return;
  }

  json_get_double(contents, "left", &cfg->left);
  json_get_double(contents, "top", &cfg->top);
  json_get_double(contents, "width", &cfg->width);
  json_get_double(contents, "height", &cfg->height);
  json_get_bool(contents, "alwaysOnTop", &cfg->always_on_top);
  json_get_double(contents, "opacity", &cfg->opacity);
  json_get_bool(contents, "collapsed", &cfg->collapsed);
  json_get_bool(contents, "hotkeyEnabled", &cfg->hotkey_enabled);

  char theme_buf[16] = {0};
  if (json_get_string(contents, "theme", theme_buf, sizeof(theme_buf))) {
    if (strcmp(theme_buf, "light") == 0 || strcmp(theme_buf, "dark") == 0) {
      snprintf(cfg->theme, sizeof(cfg->theme), "%s", theme_buf);
    }
  }

  char hk_buf[96] = {0};
  if (json_get_string(contents, "hotkey", hk_buf, sizeof(hk_buf)) && hk_buf[0]) {
    if (g_ascii_strcasecmp(hk_buf, "Ctrl+Alt+B") == 0) {
      snprintf(cfg->hotkey, sizeof(cfg->hotkey), "Ctrl+Alt+Shift+B");
    } else {
      snprintf(cfg->hotkey, sizeof(cfg->hotkey), "%s", hk_buf);
    }
  }

  g_free(contents);
}

static void save_config(OverlayApp *app) {
  gchar *dir = g_path_get_dirname(app->config_path);
  if (dir) {
    g_mkdir_with_parents(dir, 0700);
    g_free(dir);
  }

  char escaped_hk[192];
  json_escape_string(app->config.hotkey, escaped_hk, sizeof(escaped_hk));

  char theme_json[32];
  if (strcmp(app->config.theme, "light") == 0 || strcmp(app->config.theme, "dark") == 0) {
    snprintf(theme_json, sizeof(theme_json), "\"%s\"", app->config.theme);
  } else {
    snprintf(theme_json, sizeof(theme_json), "null");
  }

  char json_buf[1024];
  snprintf(
      json_buf,
      sizeof(json_buf),
      "{\n"
      "  \"left\": %.1f,\n"
      "  \"top\": %.1f,\n"
      "  \"width\": %.1f,\n"
      "  \"height\": %.1f,\n"
      "  \"alwaysOnTop\": %s,\n"
      "  \"opacity\": %.3f,\n"
      "  \"collapsed\": %s,\n"
      "  \"theme\": %s,\n"
      "  \"hotkeyEnabled\": %s,\n"
      "  \"hotkey\": \"%s\",\n"
      "  \"schemaVersion\": 2\n"
      "}\n",
      app->config.left,
      app->config.top,
      app->config.width,
      app->config.height,
      app->config.always_on_top ? "true" : "false",
      app->config.opacity,
      app->config.collapsed ? "true" : "false",
      theme_json,
      app->config.hotkey_enabled ? "true" : "false",
      escaped_hk);

  char tmp_path[1280];
  snprintf(tmp_path, sizeof(tmp_path), "%s.%d.tmp", app->config_path, (int)getpid());
  if (g_file_set_contents(tmp_path, json_buf, -1, NULL)) {
    if (rename(tmp_path, app->config_path) != 0) {
      unlink(tmp_path);
    }
  }
}

static gboolean on_save_timer(gpointer user_data) {
  OverlayApp *app = (OverlayApp *)user_data;
  app->save_timer_id = 0;
  save_config(app);
  return G_SOURCE_REMOVE;
}

static void schedule_save(OverlayApp *app) {
  if (app->save_timer_id != 0) {
    g_source_remove(app->save_timer_id);
  }
  app->save_timer_id = g_timeout_add(350, on_save_timer, app);
}

/* ---------------- Theme & WebView Messaging ---------------- */

static const char *detect_gtk_system_theme(void) {
  GtkSettings *settings = gtk_settings_get_default();
  if (!settings) return "light";
  gboolean prefer_dark = FALSE;
  gchar *theme_name = NULL;
  g_object_get(
      settings,
      "gtk-application-prefer-dark-theme",
      &prefer_dark,
      "gtk-theme-name",
      &theme_name,
      NULL);
  bool is_dark = prefer_dark;
  if (!is_dark && theme_name) {
    gchar *lower = g_ascii_strdown(theme_name, -1);
    if (strstr(lower, "dark") != NULL) is_dark = true;
    g_free(lower);
  }
  g_free(theme_name);
  return is_dark ? "dark" : "light";
}

static const char *effective_theme(OverlayApp *app) {
  if (strcmp(app->config.theme, "dark") == 0 || strcmp(app->config.theme, "light") == 0) {
    return app->config.theme;
  }
  return detect_gtk_system_theme();
}

static const char *effective_hotkey_label(OverlayApp *app) {
  return app->config.hotkey[0] ? app->config.hotkey : "Ctrl+Alt+Shift+B";
}

static void apply_webview_background(OverlayApp *app) {
  if (!app->webview) return;
  const char *theme = effective_theme(app);
  GdkRGBA bg;
  if (strcmp(theme, "dark") == 0) {
    bg.red = 20.0 / 255.0;
    bg.green = 23.0 / 255.0;
    bg.blue = 28.0 / 255.0;
    bg.alpha = 1.0;
  } else {
    bg.red = 1.0;
    bg.green = 1.0;
    bg.blue = 1.0;
    bg.alpha = 1.0;
  }
  webkit_web_view_set_background_color(app->webview, &bg);
}

static void evaluate_js(OverlayApp *app, const char *script) {
  if (!app->webview || !app->webview_ready) return;
#if WEBKIT_CHECK_VERSION(2, 40, 0)
  webkit_web_view_evaluate_javascript(app->webview, script, -1, NULL, NULL, NULL, NULL, NULL);
#else
  webkit_web_view_run_javascript(app->webview, script, NULL, NULL, NULL);
#endif
}

static void push_host_state_to_webview(OverlayApp *app) {
  if (!app->webview_ready) return;
  char escaped_hk[192];
  json_escape_string(effective_hotkey_label(app), escaped_hk, sizeof(escaped_hk));

  char js[768];
  snprintf(
      js,
      sizeof(js),
      "window.__BLACKBOARD_ON_NATIVE__ && window.__BLACKBOARD_ON_NATIVE__({"
      "\"type\":\"host-state\","
      "\"alwaysOnTop\":%s,"
      "\"opacity\":%.3f,"
      "\"collapsed\":%s,"
      "\"theme\":\"%s\","
      "\"hotkey\":\"%s\","
      "\"hotkeyEnabled\":%s,"
      "\"hotkeyRegistered\":%s"
      "});",
      app->config.always_on_top ? "true" : "false",
      app->config.opacity,
      app->config.collapsed ? "true" : "false",
      effective_theme(app),
      escaped_hk,
      app->config.hotkey_enabled ? "true" : "false",
      app->hotkey_registered ? "true" : "false");
  evaluate_js(app, js);
}

/* ---------------- X11 Global Hotkey & Antigravity Window Tracking ---------------- */

#ifdef GDK_WINDOWING_X11
static volatile int g_x11_error_code = 0;

static int x11_trap_error_handler(Display *dpy, XErrorEvent *err) {
  (void)dpy;
  g_x11_error_code = err->error_code;
  return 0;
}

static KeySym map_token_to_keysym(const char *upper, bool *out_is_fn) {
  *out_is_fn = false;
  size_t len = strlen(upper);
  if (len == 1) {
    char c = upper[0];
    if (c >= 'A' && c <= 'Z') return XK_a + (c - 'A');
    if (c >= '0' && c <= '9') return XK_0 + (c - '0');
  }
  if (upper[0] == 'F' && len >= 2 && len <= 3) {
    int fn = atoi(upper + 1);
    if (fn >= 1 && fn <= 24) {
      *out_is_fn = true;
      return XK_F1 + (fn - 1);
    }
  }
  if (strcmp(upper, "SPACE") == 0 || strcmp(upper, "SPACEBAR") == 0) return XK_space;
  if (strcmp(upper, "TAB") == 0) return XK_Tab;
  if (strcmp(upper, "ENTER") == 0 || strcmp(upper, "RETURN") == 0) return XK_Return;
  if (strcmp(upper, "BACKQUOTE") == 0 || strcmp(upper, "TILDE") == 0 || strcmp(upper, "`") == 0) return XK_grave;
  if (strcmp(upper, "MINUS") == 0 || strcmp(upper, "-") == 0) return XK_minus;
  if (strcmp(upper, "EQUAL") == 0 || strcmp(upper, "=") == 0) return XK_equal;
  if (strcmp(upper, "BRACKETLEFT") == 0 || strcmp(upper, "[") == 0) return XK_bracketleft;
  if (strcmp(upper, "BRACKETRIGHT") == 0 || strcmp(upper, "]") == 0) return XK_bracketright;
  if (strcmp(upper, "BACKSLASH") == 0 || strcmp(upper, "\\") == 0) return XK_backslash;
  if (strcmp(upper, "SEMICOLON") == 0 || strcmp(upper, ";") == 0) return XK_semicolon;
  if (strcmp(upper, "QUOTE") == 0 || strcmp(upper, "'") == 0) return XK_apostrophe;
  if (strcmp(upper, "COMMA") == 0 || strcmp(upper, ",") == 0) return XK_comma;
  if (strcmp(upper, "PERIOD") == 0 || strcmp(upper, ".") == 0) return XK_period;
  if (strcmp(upper, "SLASH") == 0 || strcmp(upper, "/") == 0) return XK_slash;
  if (strcmp(upper, "INSERT") == 0 || strcmp(upper, "INS") == 0) return XK_Insert;
  if (strcmp(upper, "DELETE") == 0 || strcmp(upper, "DEL") == 0) return XK_Delete;
  if (strcmp(upper, "BACKSPACE") == 0) return XK_BackSpace;
  if (strcmp(upper, "HOME") == 0) return XK_Home;
  if (strcmp(upper, "END") == 0) return XK_End;
  if (strcmp(upper, "PAGEUP") == 0 || strcmp(upper, "PGUP") == 0) return XK_Prior;
  if (strcmp(upper, "PAGEDOWN") == 0 || strcmp(upper, "PGDN") == 0) return XK_Next;
  if (strcmp(upper, "UP") == 0 || strcmp(upper, "ARROWUP") == 0) return XK_Up;
  if (strcmp(upper, "DOWN") == 0 || strcmp(upper, "ARROWDOWN") == 0) return XK_Down;
  if (strcmp(upper, "LEFT") == 0 || strcmp(upper, "ARROWLEFT") == 0) return XK_Left;
  if (strcmp(upper, "RIGHT") == 0 || strcmp(upper, "ARROWRIGHT") == 0) return XK_Right;
  return NoSymbol;
}

static bool parse_x11_hotkey(const char *spec, unsigned int *out_mods, KeySym *out_sym) {
  unsigned int mods = 0;
  KeySym sym = NoSymbol;
  bool is_fn = false;

  gchar **parts = g_strsplit(spec, "+", -1);
  for (int i = 0; parts && parts[i]; i++) {
    gchar *trimmed = g_strstrip(parts[i]);
    if (!trimmed[0]) continue;
    gchar *upper = g_ascii_strup(trimmed, -1);

    if (strcmp(upper, "CTRL") == 0 || strcmp(upper, "CONTROL") == 0) {
      mods |= ControlMask;
    } else if (strcmp(upper, "ALT") == 0 || strcmp(upper, "OPTION") == 0 || strcmp(upper, "OPT") == 0) {
      mods |= Mod1Mask;
    } else if (strcmp(upper, "SHIFT") == 0) {
      mods |= ShiftMask;
    } else if (
        strcmp(upper, "META") == 0 ||
        strcmp(upper, "SUPER") == 0 ||
        strcmp(upper, "WIN") == 0 ||
        strcmp(upper, "WINDOWS") == 0 ||
        strcmp(upper, "CMD") == 0 ||
        strcmp(upper, "COMMAND") == 0) {
      mods |= Mod4Mask;
    } else {
      sym = map_token_to_keysym(upper, &is_fn);
    }
    g_free(upper);
  }
  g_strfreev(parts);

  bool has_primary = (mods & (ControlMask | Mod1Mask | Mod4Mask)) != 0;
  if (sym == NoSymbol || (!has_primary && !((mods & ShiftMask) != 0 && is_fn))) {
    return false;
  }
  *out_mods = mods;
  *out_sym = sym;
  return true;
}

static void unregister_configured_hotkey(OverlayApp *app) {
  if (!app->is_x11 || app->grabbed_keycode <= 0) {
    app->hotkey_registered = false;
    return;
  }
  Display *dpy = GDK_DISPLAY_XDISPLAY(gdk_display_get_default());
  Window root = DefaultRootWindow(dpy);
  int (*old_handler)(Display *, XErrorEvent *) = XSetErrorHandler(x11_trap_error_handler);

  unsigned int masks[4] = {
      app->grabbed_mods,
      app->grabbed_mods | LockMask,
      app->grabbed_mods | Mod2Mask,
      app->grabbed_mods | LockMask | Mod2Mask,
  };
  for (int i = 0; i < 4; i++) {
    XUngrabKey(dpy, app->grabbed_keycode, masks[i], root);
  }
  XSync(dpy, False);
  XSetErrorHandler(old_handler);

  app->grabbed_keycode = 0;
  app->grabbed_mods = 0;
  app->hotkey_registered = false;
}

static void register_configured_hotkey(OverlayApp *app) {
  unregister_configured_hotkey(app);
  if (!app->is_x11 || app->is_recording_hotkey || !app->config.hotkey_enabled) {
    app->hotkey_registered = false;
    return;
  }

  unsigned int mods = 0;
  KeySym sym = NoSymbol;
  if (!parse_x11_hotkey(effective_hotkey_label(app), &mods, &sym)) {
    app->hotkey_registered = false;
    return;
  }

  Display *dpy = GDK_DISPLAY_XDISPLAY(gdk_display_get_default());
  int keycode = XKeysymToKeycode(dpy, sym);
  if (keycode <= 0) {
    app->hotkey_registered = false;
    return;
  }

  Window root = DefaultRootWindow(dpy);
  g_x11_error_code = 0;
  int (*old_handler)(Display *, XErrorEvent *) = XSetErrorHandler(x11_trap_error_handler);

  unsigned int masks[4] = {
      mods,
      mods | LockMask,
      mods | Mod2Mask,
      mods | LockMask | Mod2Mask,
  };
  for (int i = 0; i < 4; i++) {
    XGrabKey(dpy, keycode, masks[i], root, False, GrabModeAsync, GrabModeAsync);
  }
  XSync(dpy, False);

  if (g_x11_error_code != 0) {
    for (int i = 0; i < 4; i++) {
      XUngrabKey(dpy, keycode, masks[i], root);
    }
    XSync(dpy, False);
    XSetErrorHandler(old_handler);
    app->hotkey_registered = false;
    return;
  }

  XSetErrorHandler(old_handler);
  app->grabbed_keycode = keycode;
  app->grabbed_mods = mods;
  app->hotkey_registered = true;
}

static Window x11_get_active_window(Display *dpy) {
  Atom prop = XInternAtom(dpy, "_NET_ACTIVE_WINDOW", True);
  if (prop == None) return None;

  Atom actual_type = None;
  int actual_format = 0;
  unsigned long nitems = 0, bytes_after = 0;
  unsigned char *data = NULL;

  int (*old_handler)(Display *, XErrorEvent *) = XSetErrorHandler(x11_trap_error_handler);
  int status = XGetWindowProperty(
      dpy,
      DefaultRootWindow(dpy),
      prop,
      0,
      1,
      False,
      XA_WINDOW,
      &actual_type,
      &actual_format,
      &nitems,
      &bytes_after,
      &data);
  XSetErrorHandler(old_handler);

  Window win = None;
  if (status == Success && data && nitems >= 1) {
    win = *(Window *)data;
  }
  if (data) XFree(data);
  return win;
}

static void x11_activate_window(Display *dpy, Window target) {
  if (target == None) return;
  Atom net_active = XInternAtom(dpy, "_NET_ACTIVE_WINDOW", False);
  XEvent ev;
  memset(&ev, 0, sizeof(ev));
  ev.xclient.type = ClientMessage;
  ev.xclient.window = target;
  ev.xclient.message_type = net_active;
  ev.xclient.format = 32;
  ev.xclient.data.l[0] = 2;
  ev.xclient.data.l[1] = CurrentTime;

  int (*old_handler)(Display *, XErrorEvent *) = XSetErrorHandler(x11_trap_error_handler);
  XSendEvent(
      dpy,
      DefaultRootWindow(dpy),
      False,
      SubstructureRedirectMask | SubstructureNotifyMask,
      &ev);
  XFlush(dpy);
  XSetErrorHandler(old_handler);
}

static bool x11_is_antigravity_window(Display *dpy, Window win) {
  if (win == None) return false;
  int (*old_handler)(Display *, XErrorEvent *) = XSetErrorHandler(x11_trap_error_handler);

  bool matched = false;
  XClassHint ch = {NULL, NULL};
  if (XGetClassHint(dpy, win, &ch)) {
    if ((ch.res_name && strcasestr(ch.res_name, "antigravity")) ||
        (ch.res_class && strcasestr(ch.res_class, "antigravity"))) {
      matched = true;
    }
    if (ch.res_name) XFree(ch.res_name);
    if (ch.res_class) XFree(ch.res_class);
  }

  if (!matched) {
    Atom pid_atom = XInternAtom(dpy, "_NET_WM_PID", True);
    if (pid_atom != None) {
      Atom actual_type = None;
      int actual_format = 0;
      unsigned long nitems = 0, bytes_after = 0;
      unsigned char *data = NULL;
      if (XGetWindowProperty(
              dpy, win, pid_atom, 0, 1, False, XA_CARDINAL,
              &actual_type, &actual_format, &nitems, &bytes_after, &data) == Success &&
          data && nitems >= 1) {
        unsigned long pid = *(unsigned long *)data;
        if (pid == (unsigned long)getpid()) {
          matched = true;
        } else if (pid > 0) {
          char comm_path[64];
          snprintf(comm_path, sizeof(comm_path), "/proc/%lu/comm", pid);
          gchar *comm = NULL;
          if (g_file_get_contents(comm_path, &comm, NULL, NULL) && comm) {
            if (strcasestr(comm, "antigravity") != NULL) matched = true;
            g_free(comm);
          }
        }
      }
      if (data) XFree(data);
    }
  }

  XSetErrorHandler(old_handler);
  return matched;
}
#else
static void unregister_configured_hotkey(OverlayApp *app) { app->hotkey_registered = false; }
static void register_configured_hotkey(OverlayApp *app) { app->hotkey_registered = false; }
#endif

/* ---------------- Window Geometry, Collapse/Expand & Focus ---------------- */

static void get_primary_workarea(GdkRectangle *out) {
  GdkDisplay *display = gdk_display_get_default();
  GdkMonitor *mon = display ? gdk_display_get_primary_monitor(display) : NULL;
  if (!mon && display && gdk_display_get_n_monitors(display) > 0) {
    mon = gdk_display_get_monitor(display, 0);
  }
  if (mon) {
    gdk_monitor_get_workarea(mon, out);
  } else {
    out->x = 0;
    out->y = 0;
    out->width = 1440;
    out->height = 900;
  }
}

static void compute_default_top_left_anchor(int *out_left, int *out_top) {
  GdkRectangle wa;
  get_primary_workarea(&wa);
  *out_left = wa.x + 286;
  *out_top = wa.y + 50;
}

static void apply_initial_geometry(OverlayApp *app) {
  GdkRectangle wa;
  get_primary_workarea(&wa);

  int w = app->config.collapsed
              ? PET_SIZE
              : clamp_int(app->expanded_width, MIN_EXPANDED_WIDTH, MAX(MIN_EXPANDED_WIDTH, wa.width - 32));
  int h = app->config.collapsed
              ? PET_SIZE
              : clamp_int(app->expanded_height, MIN_EXPANDED_HEIGHT, MAX(MIN_EXPANDED_HEIGHT, wa.height - 32));

  gtk_window_set_resizable(GTK_WINDOW(app->window), !app->config.collapsed);
  gtk_widget_set_size_request(
      app->window,
      app->config.collapsed ? PET_SIZE : MIN_EXPANDED_WIDTH,
      app->config.collapsed ? PET_SIZE : MIN_EXPANDED_HEIGHT);
  gtk_window_resize(GTK_WINDOW(app->window), w, h);

  int left = 0, top = 0;
  if (app->config.left >= 0 && app->config.top >= 0) {
    left = clamp_int((int)round(app->config.left), wa.x + 4, wa.x + wa.width - w - 4);
    top = clamp_int((int)round(app->config.top), wa.y + 4, wa.y + wa.height - h - 4);
  } else {
    compute_default_top_left_anchor(&left, &top);
    left = clamp_int(left, wa.x + 8, wa.x + wa.width - w - 8);
    top = clamp_int(top, wa.y + 8, wa.y + wa.height - h - 8);
  }
  gtk_window_move(GTK_WINDOW(app->window), left, top);
}

static void set_collapsed(OverlayApp *app, bool collapsed) {
  if (app->config.collapsed == collapsed) return;
  app->suppress_geometry_save = true;

  GdkRectangle wa;
  get_primary_workarea(&wa);
  gint cur_x = 0, cur_y = 0, cur_w = 0, cur_h = 0;
  gtk_window_get_position(GTK_WINDOW(app->window), &cur_x, &cur_y);
  gtk_window_get_size(GTK_WINDOW(app->window), &cur_w, &cur_h);

  if (collapsed) {
    app->expanded_width = MAX(MIN_EXPANDED_WIDTH, cur_w);
    app->expanded_height = MAX(MIN_EXPANDED_HEIGHT, cur_h);
    app->config.width = app->expanded_width;
    app->config.height = app->expanded_height;
    app->config.collapsed = true;

    gtk_widget_set_size_request(app->window, PET_SIZE, PET_SIZE);
    gtk_window_resize(GTK_WINDOW(app->window), PET_SIZE, PET_SIZE);
    gtk_window_set_resizable(GTK_WINDOW(app->window), FALSE);
  } else {
    int target_w = MAX(MIN_EXPANDED_WIDTH, app->expanded_width);
    int target_h = MAX(MIN_EXPANDED_HEIGHT, app->expanded_height);
    app->config.collapsed = false;

    gtk_window_set_resizable(GTK_WINDOW(app->window), TRUE);
    gtk_widget_set_size_request(app->window, MIN_EXPANDED_WIDTH, MIN_EXPANDED_HEIGHT);
    gtk_window_resize(GTK_WINDOW(app->window), target_w, target_h);

    int next_x = clamp_int(cur_x, wa.x + 8, wa.x + wa.width - target_w - 8);
    int next_y = clamp_int(cur_y, wa.y + 8, wa.y + wa.height - target_h - 8);
    gtk_window_move(GTK_WINDOW(app->window), next_x, next_y);
  }

  app->suppress_geometry_save = false;
  push_host_state_to_webview(app);
}

static void position_near_anchor(OverlayApp *app, double anchor_x, double anchor_y) {
  GdkRectangle wa;
  get_primary_workarea(&wa);
  int target_w = MAX(MIN_EXPANDED_WIDTH, app->expanded_width);
  int target_h = MAX(MIN_EXPANDED_HEIGHT, app->expanded_height);

  int next_left = (int)round(anchor_x) + 16;
  if (next_left + target_w > wa.x + wa.width - 8) {
    next_left = (int)round(anchor_x) - target_w - 16;
  }
  next_left = clamp_int(next_left, wa.x + 8, wa.x + wa.width - target_w - 8);
  int next_top = clamp_int((int)round(anchor_y) - 24, wa.y + 8, wa.y + wa.height - target_h - 8);

  app->suppress_geometry_save = true;
  gtk_window_move(GTK_WINDOW(app->window), next_left, next_top);
  app->config.left = next_left;
  app->config.top = next_top;
  app->suppress_geometry_save = false;
}

static void hide_or_collapse(OverlayApp *app) {
  set_collapsed(app, true);
  schedule_save(app);
  if (app->companion_mode) {
    app->hidden_by_host_switch = true;
    gtk_widget_hide(app->window);
  }
}

static void focus_overlay_window(OverlayApp *app, bool expand, bool has_anchor, double ax, double ay) {
  if (expand && app->config.collapsed) {
    set_collapsed(app, false);
  }
  if (has_anchor) {
    position_near_anchor(app, ax, ay);
  }
  app->hidden_by_host_switch = false;
  gtk_widget_show_all(app->window);
  gtk_window_set_keep_above(GTK_WINDOW(app->window), TRUE);
  gtk_window_present(GTK_WINDOW(app->window));
  gtk_widget_grab_focus(GTK_WIDGET(app->webview));
}

static void toggle_overlay_window(OverlayApp *app, bool has_anchor, double ax, double ay) {
  bool visible = !app->hidden_by_host_switch && gtk_widget_get_visible(app->window);
  if (!visible || app->config.collapsed) {
#ifdef GDK_WINDOWING_X11
    if (app->is_x11) {
      Display *dpy = GDK_DISPLAY_XDISPLAY(gdk_display_get_default());
      Window active = x11_get_active_window(dpy);
      GdkWindow *gdk_win = gtk_widget_get_window(app->window);
      Window own_xid = gdk_win ? GDK_WINDOW_XID(gdk_win) : None;
      if (active != None && active != own_xid) {
        app->prev_active_xid = active;
      }
    }
#endif
    app->hotkey_grace_until_us = g_get_monotonic_time() + 800 * 1000;
    focus_overlay_window(app, true, has_anchor, ax, ay);
    schedule_save(app);
    return;
  }

  hide_or_collapse(app);
#ifdef GDK_WINDOWING_X11
  if (app->is_x11 && app->prev_active_xid != None) {
    Display *dpy = GDK_DISPLAY_XDISPLAY(gdk_display_get_default());
    x11_activate_window(dpy, app->prev_active_xid);
    app->prev_active_xid = None;
  }
#endif
}

static void sync_visibility_with_antigravity(OverlayApp *app) {
  if (app->companion_mode && app->config.collapsed) {
    if (!app->hidden_by_host_switch) {
      app->hidden_by_host_switch = true;
      gtk_widget_hide(app->window);
    }
    return;
  }

  if (app->config.always_on_top) {
    if (app->hidden_by_host_switch) {
      app->hidden_by_host_switch = false;
      gtk_widget_show_all(app->window);
      gtk_window_set_keep_above(GTK_WINDOW(app->window), TRUE);
    }
    return;
  }

  if (app->is_recording_hotkey || g_get_monotonic_time() < app->hotkey_grace_until_us) {
    return;
  }

#ifdef GDK_WINDOWING_X11
  if (!app->is_x11) return;
  Display *dpy = GDK_DISPLAY_XDISPLAY(gdk_display_get_default());
  Window active = x11_get_active_window(dpy);
  if (active == None) return;

  GdkWindow *gdk_win = gtk_widget_get_window(app->window);
  Window own_xid = gdk_win ? GDK_WINDOW_XID(gdk_win) : None;
  bool should_show = (active == own_xid) || x11_is_antigravity_window(dpy, active);

  if (should_show && app->hidden_by_host_switch) {
    app->hidden_by_host_switch = false;
    gtk_widget_show_all(app->window);
    gtk_window_set_keep_above(GTK_WINDOW(app->window), TRUE);
  } else if (!should_show && !app->hidden_by_host_switch) {
    app->hidden_by_host_switch = true;
    gtk_widget_hide(app->window);
  }
#endif
}

static gboolean on_follow_timer(gpointer user_data) {
  sync_visibility_with_antigravity((OverlayApp *)user_data);
  return G_SOURCE_CONTINUE;
}

static void sync_external_url(OverlayApp *app, const char *next_url) {
  if (!next_url || !next_url[0]) return;
  if (strcmp(next_url, app->current_url) == 0) return;
  snprintf(app->current_url, sizeof(app->current_url), "%s", next_url);
  if (app->webview) {
    webkit_web_view_load_uri(app->webview, app->current_url);
  }
}

static void quit_overlay(OverlayApp *app) {
  if (app->save_timer_id != 0) {
    g_source_remove(app->save_timer_id);
    app->save_timer_id = 0;
  }
  if (app->follow_timer_id != 0) {
    g_source_remove(app->follow_timer_id);
    app->follow_timer_id = 0;
  }
  unregister_configured_hotkey(app);
  if (app->ipc_listen_fd >= 0) {
    close(app->ipc_listen_fd);
    app->ipc_listen_fd = -1;
    unlink(app->socket_path);
  }
  save_config(app);
  gtk_main_quit();
}

/* ---------------- Native Drag, 8-Edge Resize & WebKitGTK Messages ---------------- */

static void get_pointer_root_coords(gint *out_x, gint *out_y) {
  *out_x = 0;
  *out_y = 0;
  GdkDisplay *display = gdk_display_get_default();
  GdkSeat *seat = display ? gdk_display_get_default_seat(display) : NULL;
  GdkDevice *pointer = seat ? gdk_seat_get_pointer(seat) : NULL;
  if (pointer) {
    gdk_device_get_position(pointer, NULL, out_x, out_y);
  }
}

static GdkWindowEdge map_edge_string(const char *edge) {
  if (!edge) return GDK_WINDOW_EDGE_SOUTH_EAST;
  if (strcmp(edge, "n") == 0) return GDK_WINDOW_EDGE_NORTH;
  if (strcmp(edge, "s") == 0) return GDK_WINDOW_EDGE_SOUTH;
  if (strcmp(edge, "e") == 0) return GDK_WINDOW_EDGE_EAST;
  if (strcmp(edge, "w") == 0) return GDK_WINDOW_EDGE_WEST;
  if (strcmp(edge, "nw") == 0) return GDK_WINDOW_EDGE_NORTH_WEST;
  if (strcmp(edge, "ne") == 0) return GDK_WINDOW_EDGE_NORTH_EAST;
  if (strcmp(edge, "sw") == 0) return GDK_WINDOW_EDGE_SOUTH_WEST;
  return GDK_WINDOW_EDGE_SOUTH_EAST;
}

static void handle_js_command(OverlayApp *app, const char *json) {
  char msg_type[48] = {0};
  if (!json_get_string(json, "type", msg_type, sizeof(msg_type))) return;

  if (strcmp(msg_type, "ready") == 0) {
    app->webview_ready = true;
    push_host_state_to_webview(app);
  } else if (strcmp(msg_type, "start-drag") == 0) {
    gint rx = 0, ry = 0;
    get_pointer_root_coords(&rx, &ry);
    gtk_window_begin_move_drag(GTK_WINDOW(app->window), 1, rx, ry, GDK_CURRENT_TIME);
  } else if (strcmp(msg_type, "start-resize") == 0) {
    if (!app->config.collapsed) {
      char edge[12] = {0};
      json_get_string(json, "edge", edge, sizeof(edge));
      gint rx = 0, ry = 0;
      get_pointer_root_coords(&rx, &ry);
      gtk_window_begin_resize_drag(
          GTK_WINDOW(app->window), map_edge_string(edge), 1, rx, ry, GDK_CURRENT_TIME);
    }
  } else if (strcmp(msg_type, "set-topmost") == 0) {
    bool val = false;
    if (json_get_bool(json, "value", &val)) {
      app->config.always_on_top = val;
      sync_visibility_with_antigravity(app);
      schedule_save(app);
    }
  } else if (strcmp(msg_type, "set-opacity") == 0) {
    double op = 0.96;
    if (json_get_double(json, "value", &op)) {
      app->config.opacity = clamp_double(op, 0.65, 1.0);
      gtk_widget_set_opacity(app->window, app->config.opacity);
      schedule_save(app);
    }
  } else if (strcmp(msg_type, "set-collapsed") == 0) {
    bool col = false;
    if (json_get_bool(json, "value", &col)) {
      if (col) {
        hide_or_collapse(app);
      } else {
        set_collapsed(app, false);
        schedule_save(app);
      }
    }
  } else if (strcmp(msg_type, "reset-position") == 0) {
    int left = 286, top = 50;
    compute_default_top_left_anchor(&left, &top);
    gtk_window_move(GTK_WINDOW(app->window), left, top);
    app->config.left = left;
    app->config.top = top;
    schedule_save(app);
  } else if (strcmp(msg_type, "set-theme") == 0) {
    char th[16] = {0};
    if (json_get_string(json, "value", th, sizeof(th))) {
      if (strcmp(th, "light") == 0 || strcmp(th, "dark") == 0) {
        snprintf(app->config.theme, sizeof(app->config.theme), "%s", th);
        apply_webview_background(app);
        schedule_save(app);
      }
    }
  } else if (strcmp(msg_type, "set-hotkey-enabled") == 0) {
    bool en = true;
    if (json_get_bool(json, "value", &en)) {
      app->is_recording_hotkey = false;
      app->config.hotkey_enabled = en;
      register_configured_hotkey(app);
      push_host_state_to_webview(app);
      schedule_save(app);
    }
  } else if (strcmp(msg_type, "set-hotkey") == 0) {
    char spec[96] = {0};
    if (json_get_string(json, "value", spec, sizeof(spec))) {
      app->is_recording_hotkey = false;
      g_strstrip(spec);
      if (spec[0] == '\0') {
        app->config.hotkey_enabled = false;
      } else {
        snprintf(app->config.hotkey, sizeof(app->config.hotkey), "%s", spec);
        app->config.hotkey_enabled = true;
      }
      register_configured_hotkey(app);
      push_host_state_to_webview(app);
      schedule_save(app);
    }
  } else if (strcmp(msg_type, "set-hotkey-recording") == 0) {
    bool rec = false;
    if (json_get_bool(json, "value", &rec)) {
      app->is_recording_hotkey = rec;
      if (rec) {
        unregister_configured_hotkey(app);
      } else {
        register_configured_hotkey(app);
        push_host_state_to_webview(app);
      }
    }
  } else if (strcmp(msg_type, "focus-window") == 0) {
    bool expand = true;
    json_get_bool(json, "expand", &expand);
    double ax = 0, ay = 0;
    bool has_ax = json_get_double(json, "anchorX", &ax);
    bool has_ay = json_get_double(json, "anchorY", &ay);
    app->hotkey_grace_until_us = g_get_monotonic_time() + 800 * 1000;
    focus_overlay_window(app, expand, has_ax && has_ay, ax, ay);
  } else if (strcmp(msg_type, "toggle-window") == 0) {
    bool comp = false;
    if (json_get_bool(json, "companion", &comp)) {
      app->companion_mode = comp;
    }
    double ax = 0, ay = 0;
    bool has_ax = json_get_double(json, "anchorX", &ax);
    bool has_ay = json_get_double(json, "anchorY", &ay);
    toggle_overlay_window(app, has_ax && has_ay, ax, ay);
  } else if (strcmp(msg_type, "hide-window") == 0 || strcmp(msg_type, "close-window") == 0) {
    hide_or_collapse(app);
  } else if (strcmp(msg_type, "quit-overlay") == 0) {
    quit_overlay(app);
  }
}

static void on_script_message(
    WebKitUserContentManager *manager,
    WebKitJavascriptResult *js_result,
    gpointer user_data) {
  (void)manager;
  OverlayApp *app = (OverlayApp *)user_data;
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wdeprecated-declarations"
  JSCValue *val = webkit_javascript_result_get_js_value(js_result);
#pragma GCC diagnostic pop
  if (!val) return;
  char *str = jsc_value_to_string(val);
  if (str) {
    handle_js_command(app, str);
    g_free(str);
  }
}

static void on_load_changed(WebKitWebView *web_view, WebKitLoadEvent load_event, gpointer user_data) {
  (void)web_view;
  OverlayApp *app = (OverlayApp *)user_data;
  if (load_event == WEBKIT_LOAD_FINISHED) {
    app->webview_ready = true;
    push_host_state_to_webview(app);
  }
}

static gboolean on_configure_event(GtkWidget *widget, GdkEventConfigure *event, gpointer user_data) {
  (void)widget;
  OverlayApp *app = (OverlayApp *)user_data;
  if (!app->suppress_geometry_save) {
    if (!app->config.collapsed) {
      app->expanded_width = MAX(MIN_EXPANDED_WIDTH, event->width);
      app->expanded_height = MAX(MIN_EXPANDED_HEIGHT, event->height);
      app->config.width = app->expanded_width;
      app->config.height = app->expanded_height;
    }
    app->config.left = event->x;
    app->config.top = event->y;
    schedule_save(app);
  }
  return FALSE;
}

static gboolean on_delete_event(GtkWidget *widget, GdkEvent *event, gpointer user_data) {
  (void)widget;
  (void)event;
  hide_or_collapse((OverlayApp *)user_data);
  return TRUE;
}

#ifdef GDK_WINDOWING_X11
static GdkFilterReturn on_x11_root_event(GdkXEvent *gdk_xevent, GdkEvent *event, gpointer data) {
  (void)event;
  OverlayApp *app = (OverlayApp *)data;
  XEvent *xev = (XEvent *)gdk_xevent;
  if (xev->type == KeyPress && app->hotkey_registered && app->grabbed_keycode > 0) {
    unsigned int clean_mods = xev->xkey.state & (ControlMask | Mod1Mask | ShiftMask | Mod4Mask);
    if ((int)xev->xkey.keycode == app->grabbed_keycode && clean_mods == app->grabbed_mods) {
      toggle_overlay_window(app, false, 0, 0);
      return GDK_FILTER_REMOVE;
    }
  }
  return GDK_FILTER_CONTINUE;
}
#endif

/* ---------------- Unix Domain Socket Single-Instance IPC ---------------- */

static void build_socket_path(char *out, size_t out_size) {
  snprintf(out, out_size, "/tmp/agent-blackboard-overlay-%u.sock", (unsigned int)getuid());
}

static bool send_ipc_to_existing(
    const char *sock_path,
    const char *verb,
    const char *url,
    bool has_anchor,
    double ax,
    double ay) {
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return false;

  struct sockaddr_un addr;
  memset(&addr, 0, sizeof(addr));
  addr.sun_family = AF_UNIX;
  snprintf(addr.sun_path, sizeof(addr.sun_path), "%s", sock_path);

  if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
    close(fd);
    return false;
  }

  char anchor_part[64] = {0};
  if (has_anchor) {
    snprintf(anchor_part, sizeof(anchor_part), "%.1f,%.1f", ax, ay);
  }
  char payload[2300];
  snprintf(payload, sizeof(payload), "%s|%s|%s", verb, url ? url : "", anchor_part);
  ssize_t ignored = write(fd, payload, strlen(payload));
  (void)ignored;
  close(fd);
  return true;
}

static gboolean on_ipc_accept(GIOChannel *source, GIOCondition cond, gpointer user_data) {
  (void)source;
  OverlayApp *app = (OverlayApp *)user_data;
  if (!(cond & G_IO_IN) || app->ipc_listen_fd < 0) return G_SOURCE_CONTINUE;

  int client = accept(app->ipc_listen_fd, NULL, NULL);
  if (client < 0) return G_SOURCE_CONTINUE;

  char buf[2500] = {0};
  ssize_t n = read(client, buf, sizeof(buf) - 1);
  close(client);
  if (n <= 0) return G_SOURCE_CONTINUE;

  g_strstrip(buf);
  gchar **parts = g_strsplit(buf, "|", 3);
  const char *verb = (parts && parts[0]) ? parts[0] : "";
  const char *next_url = (parts && parts[1] && parts[1][0]) ? parts[1] : NULL;
  bool has_anchor = false;
  double ax = 0, ay = 0;
  if (parts && parts[2] && parts[2][0]) {
    if (sscanf(parts[2], "%lf,%lf", &ax, &ay) == 2) {
      has_anchor = true;
    }
  }

  if (strcmp(verb, "QUIT") == 0) {
    g_strfreev(parts);
    quit_overlay(app);
    return G_SOURCE_REMOVE;
  }
  if (strcmp(verb, "HIDE") == 0) {
    hide_or_collapse(app);
  } else if (strcmp(verb, "TOGGLE") == 0) {
    sync_external_url(app, next_url);
    toggle_overlay_window(app, has_anchor, ax, ay);
  } else {
    bool should_expand = (strcmp(verb, "SYNC") != 0);
    sync_external_url(app, next_url);
    if (should_expand) {
      app->hotkey_grace_until_us = g_get_monotonic_time() + 800 * 1000;
      focus_overlay_window(app, true, has_anchor, ax, ay);
    } else if (!(app->companion_mode && app->config.collapsed)) {
      sync_visibility_with_antigravity(app);
    }
  }

  g_strfreev(parts);
  return G_SOURCE_CONTINUE;
}

static int start_ipc_server(OverlayApp *app) {
  unlink(app->socket_path);
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return -1;

  struct sockaddr_un addr;
  memset(&addr, 0, sizeof(addr));
  addr.sun_family = AF_UNIX;
  snprintf(addr.sun_path, sizeof(addr.sun_path), "%s", app->socket_path);

  if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0 || listen(fd, 8) != 0) {
    close(fd);
    return -1;
  }
  chmod(app->socket_path, 0600);

  GIOChannel *ch = g_io_channel_unix_new(fd);
  g_io_add_watch(ch, G_IO_IN, on_ipc_accept, app);
  g_io_channel_unref(ch);
  return fd;
}

/* ---------------- CLI Argument Parsing & Startup ---------------- */

static char *try_read_bridge_url(const char *data_dir) {
  char bridge_path[1200];
  snprintf(bridge_path, sizeof(bridge_path), "%s/bridge.json", data_dir);
  gchar *contents = NULL;
  if (!g_file_get_contents(bridge_path, &contents, NULL, NULL) || !contents) {
    return NULL;
  }
  char url[2048] = {0};
  bool ok = json_get_string(contents, "url", url, sizeof(url));
  g_free(contents);
  return (ok && url[0]) ? g_strdup(url) : NULL;
}

static void parse_args(int argc, char **argv, LaunchArgs *opts) {
  memset(opts, 0, sizeof(*opts));
  const char *home = g_get_home_dir();
  snprintf(opts->data_dir, sizeof(opts->data_dir), "%s/.agent-blackboard", home ? home : "/tmp");
  opts->start_collapsed_override = -1;
  snprintf(opts->ipc_verb, sizeof(opts->ipc_verb), "EXPAND");

  for (int i = 1; i < argc; i++) {
    const char *arg = argv[i];
    if (strcmp(arg, "--url") == 0 && i + 1 < argc) {
      g_free(opts->url);
      opts->url = g_strdup(argv[++i]);
    } else if (strncmp(arg, "--url=", 6) == 0) {
      g_free(opts->url);
      opts->url = g_strdup(arg + 6);
    } else if (strcmp(arg, "--data-dir") == 0 && i + 1 < argc) {
      snprintf(opts->data_dir, sizeof(opts->data_dir), "%s", argv[++i]);
    } else if (strncmp(arg, "--data-dir=", 11) == 0) {
      snprintf(opts->data_dir, sizeof(opts->data_dir), "%s", arg + 11);
    } else if (strcmp(arg, "--start-collapsed") == 0) {
      opts->start_collapsed_override = 1;
      snprintf(opts->ipc_verb, sizeof(opts->ipc_verb), "SYNC");
    } else if (strcmp(arg, "--start-expanded") == 0) {
      opts->start_collapsed_override = 0;
      snprintf(opts->ipc_verb, sizeof(opts->ipc_verb), "EXPAND");
    } else if (strcmp(arg, "--toggle") == 0) {
      opts->start_collapsed_override = 0;
      snprintf(opts->ipc_verb, sizeof(opts->ipc_verb), "TOGGLE");
    } else if (strcmp(arg, "--hide") == 0) {
      opts->start_collapsed_override = 1;
      snprintf(opts->ipc_verb, sizeof(opts->ipc_verb), "HIDE");
    } else if (strcmp(arg, "--companion") == 0 || strcmp(arg, "--hide-orb") == 0) {
      opts->companion_mode = true;
    } else if (strcmp(arg, "--anchor-x") == 0 && i + 1 < argc) {
      opts->anchor_x = atof(argv[++i]);
      opts->has_anchor = true;
    } else if (strncmp(arg, "--anchor-x=", 11) == 0) {
      opts->anchor_x = atof(arg + 11);
      opts->has_anchor = true;
    } else if (strcmp(arg, "--anchor-y") == 0 && i + 1 < argc) {
      opts->anchor_y = atof(argv[++i]);
      opts->has_anchor = true;
    } else if (strncmp(arg, "--anchor-y=", 11) == 0) {
      opts->anchor_y = atof(arg + 11);
      opts->has_anchor = true;
    } else if (strcmp(arg, "--quit") == 0) {
      opts->quit_existing = true;
    }
  }
}

int main(int argc, char **argv) {
  LaunchArgs opts;
  parse_args(argc, argv, &opts);

  char sock_path[96];
  build_socket_path(sock_path, sizeof(sock_path));

  if (opts.quit_existing) {
    send_ipc_to_existing(sock_path, "QUIT", NULL, false, 0, 0);
    g_free(opts.url);
    return 0;
  }

  if (!opts.url || !opts.url[0]) {
    g_free(opts.url);
    opts.url = try_read_bridge_url(opts.data_dir);
  }

  if (send_ipc_to_existing(
          sock_path, opts.ipc_verb, opts.url, opts.has_anchor, opts.anchor_x, opts.anchor_y)) {
    g_free(opts.url);
    return 0;
  }

  if (strcmp(opts.ipc_verb, "HIDE") == 0) {
    g_free(opts.url);
    return 0;
  }

  if (!opts.url || !opts.url[0]) {
    fprintf(stderr, "[agent-blackboard-overlay] Missing --url and no active bridge.json found.\n");
    g_free(opts.url);
    return 1;
  }

  /* Prefer X11 / XWayland when available for window coordinates, skip-taskbar & XGrabKey */
  gdk_set_allowed_backends("x11,*");
  gtk_init(&argc, &argv);

  OverlayApp app;
  memset(&app, 0, sizeof(app));
  snprintf(app.socket_path, sizeof(app.socket_path), "%s", sock_path);
  snprintf(app.config_path, sizeof(app.config_path), "%s/overlay-window.json", opts.data_dir);
  snprintf(app.current_url, sizeof(app.current_url), "%s", opts.url);
  g_free(opts.url);

  load_config(app.config_path, &app.config);
  app.companion_mode = opts.companion_mode;
  if (opts.start_collapsed_override >= 0) {
    app.config.collapsed = (opts.start_collapsed_override == 1);
  }
  app.expanded_width = MAX(MIN_EXPANDED_WIDTH, (int)round(app.config.width));
  app.expanded_height = MAX(MIN_EXPANDED_HEIGHT, (int)round(app.config.height));

#ifdef GDK_WINDOWING_X11
  app.is_x11 = GDK_IS_X11_DISPLAY(gdk_display_get_default());
#endif

  app.window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
  gtk_window_set_title(GTK_WINDOW(app.window), "Agent Blackboard");
  gtk_window_set_decorated(GTK_WINDOW(app.window), FALSE);
  gtk_window_set_skip_taskbar_hint(GTK_WINDOW(app.window), TRUE);
  gtk_window_set_skip_pager_hint(GTK_WINDOW(app.window), TRUE);
  gtk_window_set_type_hint(GTK_WINDOW(app.window), GDK_WINDOW_TYPE_HINT_UTILITY);
  gtk_window_set_keep_above(GTK_WINDOW(app.window), TRUE);

  GdkScreen *screen = gtk_widget_get_screen(app.window);
  GdkVisual *rgba = screen ? gdk_screen_get_rgba_visual(screen) : NULL;
  if (rgba) {
    gtk_widget_set_visual(app.window, rgba);
  }
  gtk_widget_set_app_paintable(app.window, TRUE);

  apply_initial_geometry(&app);

  WebKitUserContentManager *ucm = webkit_user_content_manager_new();
  g_signal_connect(ucm, "script-message-received::blackboard", G_CALLBACK(on_script_message), &app);
  webkit_user_content_manager_register_script_message_handler(ucm, "blackboard");

  app.webview = WEBKIT_WEB_VIEW(webkit_web_view_new_with_user_content_manager(ucm));
  WebKitSettings *wk_settings = webkit_web_view_get_settings(app.webview);
  webkit_settings_set_enable_developer_extras(wk_settings, TRUE);
  apply_webview_background(&app);

  g_signal_connect(app.webview, "load-changed", G_CALLBACK(on_load_changed), &app);
  g_signal_connect(app.window, "configure-event", G_CALLBACK(on_configure_event), &app);
  g_signal_connect(app.window, "delete-event", G_CALLBACK(on_delete_event), &app);

  gtk_container_add(GTK_CONTAINER(app.window), GTK_WIDGET(app.webview));
  webkit_web_view_load_uri(app.webview, app.current_url);

#ifdef GDK_WINDOWING_X11
  if (app.is_x11) {
    GdkWindow *root_win = gdk_get_default_root_window();
    if (root_win) {
      gdk_window_set_events(root_win, gdk_window_get_events(root_win) | GDK_KEY_PRESS_MASK);
      gdk_window_add_filter(root_win, on_x11_root_event, &app);
    }
    register_configured_hotkey(&app);
  }
#endif

  app.ipc_listen_fd = start_ipc_server(&app);
  app.follow_timer_id = g_timeout_add(200, on_follow_timer, &app);

  if (app.companion_mode && app.config.collapsed) {
    app.hidden_by_host_switch = true;
    gtk_widget_realize(app.window);
  } else {
    if (opts.has_anchor && !app.config.collapsed) {
      position_near_anchor(&app, opts.anchor_x, opts.anchor_y);
    }
    gtk_widget_show_all(app.window);
    gtk_widget_set_opacity(app.window, clamp_double(app.config.opacity, 0.65, 1.0));
    sync_visibility_with_antigravity(&app);
  }

  gtk_main();
  return 0;
}
