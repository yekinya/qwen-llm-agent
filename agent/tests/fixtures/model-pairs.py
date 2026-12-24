"""Supply real AF_UNIX streams even where bind/listen is prohibited."""
import array
import os
import socket
import sys

node, script, root = sys.argv[1:]
fds = []


def keep(fd):
    os.set_inheritable(fd, True)
    fds.append(str(fd))


for _ in range(48):
    a, b = socket.socketpair()
    keep(a.detach())
    keep(b.detach())

# The Bash tool makes its own pair, then hands the server end to the test.
# This preserves kernel peer credentials even across exec.
control, tool = socket.socketpair()
tool.set_inheritable(True)
child = os.fork()
if child == 0:
    os.closerange(3, tool.fileno())
    os.execv("/bin/bash", ["bash", "-c", 'exec "$@"', "tool", sys.executable, "-IB", "-c", """
import array,os,socket,sys
channel=socket.socket(fileno=int(sys.argv[1]))
a,b=socket.socketpair()
channel.sendmsg([b'!'],[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',[a.fileno()]))])
a.close()
b.set_inheritable(True)
os.execv(sys.argv[2],[sys.argv[2],sys.argv[3],sys.argv[4],'tool',str(b.fileno())])
""", str(tool.fileno()), node, script, root])
tool.close()
_, ancillary, _, _ = control.recvmsg(1, socket.CMSG_SPACE(4))
fd = array.array("i", ancillary[0][2])[0]
keep(fd)
os.execv(node, [node, script, root, str(child), *fds])
