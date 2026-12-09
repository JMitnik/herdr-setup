// cmdwatch down|up: down = wait until Cmd has been held 0.5s (prints "down"), up = wait until Cmd is released (prints "up").
// Gives up after 20s and prints "idle", so the caller can loop. Alt/Shift/Ctrl held with Cmd count as "not a hold".
#include <ApplicationServices/ApplicationServices.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
static int cmd_only(void) {
  CGEventFlags f = CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState);
  return (f & kCGEventFlagMaskCommand) && !(f & (kCGEventFlagMaskShift | kCGEventFlagMaskAlternate | kCGEventFlagMaskControl));
}
static int cmd_any(void) { return (CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState) & kCGEventFlagMaskCommand) != 0; }
int main(int argc, char **argv) {
  int up = argc > 1 && !strcmp(argv[1], "up");
  int held_ms = 0;
  for (int t = 0; t < 20000; t += 40) {
    if (up) { if (!cmd_any()) { puts("up"); return 0; } }
    else { held_ms = cmd_only() ? held_ms + 40 : 0; if (held_ms >= 500) { puts("down"); return 0; } }
    usleep(40000);
  }
  puts("idle");
  return 0;
}
