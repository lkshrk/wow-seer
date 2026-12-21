#include <xcb/xcb.h>
#include <unistd.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
  int screen_number;
  xcb_connection_t *c = xcb_connect(NULL, &screen_number);
  if (xcb_connection_has_error(c)) return 1;
  xcb_screen_iterator_t it = xcb_setup_roots_iterator(xcb_get_setup(c));
  while (screen_number-- > 0) xcb_screen_next(&it);
  xcb_screen_t *s = it.data;
  xcb_window_t parent = s->root;
  uint32_t background = 0xff0000;
  if (argc > 1 && strcmp(argv[1], "reparent") == 0) {
    parent = xcb_generate_id(c);
    xcb_create_window(c, XCB_COPY_FROM_PARENT, parent, s->root, 0, 0, 40, 30, 0, XCB_WINDOW_CLASS_INPUT_OUTPUT, s->root_visual, XCB_CW_BACK_PIXEL, &background);
    xcb_map_window(c, parent);
  }
  xcb_window_t w = xcb_generate_id(c);
  xcb_create_window(c, XCB_COPY_FROM_PARENT, w, parent, 0, 0, 32, 24, 0, XCB_WINDOW_CLASS_INPUT_OUTPUT, s->root_visual, XCB_CW_BACK_PIXEL, &background);
  xcb_intern_atom_cookie_t cookie = xcb_intern_atom(c, 0, 11, "_NET_WM_PID");
  xcb_intern_atom_reply_t *atom = xcb_intern_atom_reply(c, cookie, NULL);
  uint32_t pid = getpid();
  xcb_change_property(c, XCB_PROP_MODE_REPLACE, w, atom->atom, XCB_ATOM_CARDINAL, 32, 1, &pid);
  xcb_map_window(c, w);
  xcb_flush(c);
  puts("ready");
  fflush(stdout);
  if (argc > 1 && strcmp(argv[1], "unmap") == 0) {
    getchar();
    xcb_unmap_window(c, w);
    xcb_flush(c);
    puts("unmapped");
    fflush(stdout);
    getchar();
  } else {
    sleep(20);
  }
  xcb_destroy_window(c, w);
  xcb_disconnect(c);
  return 0;
}
