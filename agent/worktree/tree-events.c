// Read the macOS file-event journal up to a marker observed by this stream.
// Output is NUL-delimited so that every POSIX filename survives the pipe.
#include <CoreServices/CoreServices.h>
#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static char marker[PATH_MAX];
static uint64_t watermark;
static bool replay, incomplete;

static void events(ConstFSEventStreamRef stream, void *context, size_t count,
                   void *paths, const FSEventStreamEventFlags flags[],
                   const FSEventStreamEventId ids[]) {
    char **names = paths;
    for (size_t i = 0; i < count; i++) {
        if (flags[i] & (kFSEventStreamEventFlagMustScanSubDirs |
                        kFSEventStreamEventFlagUserDropped | kFSEventStreamEventFlagKernelDropped |
                        kFSEventStreamEventFlagEventIdsWrapped | kFSEventStreamEventFlagRootChanged))
            incomplete = true;
        if (!strcmp(names[i], marker)) watermark = ids[i];
        else if (replay && !(flags[i] & kFSEventStreamEventFlagHistoryDone))
            printf("%u:%s%c", flags[i], names[i], 0);
    }
    if (watermark || incomplete) CFRunLoopStop(CFRunLoopGetCurrent());
}

int main(int argc, char **argv) {
    if (argc != 2 && argc != 3) return 2;
    replay = argc == 3;
    char root[PATH_MAX];
    if (!realpath(argv[1], root) ||
        snprintf(marker, sizeof(marker), "%s/.qwen-sync.XXXXXX", root) >= sizeof(marker)) return 2;
    struct stat st;
    if (stat(root, &st)) return 2;
    CFUUIDRef volume = FSEventsCopyUUIDForDevice(st.st_dev);
    if (!volume) { fputs("이 볼륨의 FSEvents 이력을 열 수 없습니다.\n", stderr); return 1; }
    CFStringRef volumeString = CFUUIDCreateString(NULL, volume);
    char epoch[64];
    if (!CFStringGetCString(volumeString, epoch, sizeof(epoch), kCFStringEncodingASCII)) return 1;
    FSEventStreamEventId since = kFSEventStreamEventIdSinceNow;
    if (replay) {
        char saved[64], extra;
        uint64_t number;
        if (sscanf(argv[2], "%63[^:]:%" SCNu64 "%c", saved, &number, &extra) != 2 ||
            strcmp(saved, epoch) || number > FSEventsGetCurrentEventId()) {
            fputs("워크트리 볼륨 또는 이벤트 이력이 변경됐습니다.\n", stderr); return 1;
        }
        since = number;
    }
    CFStringRef path = CFStringCreateWithFileSystemRepresentation(NULL, root);
    CFArrayRef dirs = CFArrayCreate(NULL, (const void **)&path, 1, &kCFTypeArrayCallBacks);
    FSEventStreamRef stream = FSEventStreamCreate(NULL, events, NULL, dirs, since, .03,
        kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer | kFSEventStreamCreateFlagWatchRoot);
    if (!stream) return 1;
    FSEventStreamScheduleWithRunLoop(stream, CFRunLoopGetCurrent(), kCFRunLoopDefaultMode);
    if (!FSEventStreamStart(stream)) { fputs("FSEvents 스트림을 열 수 없습니다.\n",stderr); return 1; }
    int fd = mkstemp(marker);
    if (fd < 0) { perror("event marker"); return 1; }
    close(fd);
    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 15, false);
    unlink(marker);
    if (!watermark || incomplete) {
        fputs("변경 이력이 불완전하여 증분 병합을 중단했습니다.\n",stderr); return 1;
    }
    printf("%s:%" PRIu64 "%c", epoch, watermark, 0);
    return fflush(stdout) == 0 ? 0 : 1;
}
