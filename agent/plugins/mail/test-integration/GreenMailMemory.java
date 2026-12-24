// Socket-free adapter for the installed GreenMail command handler.
// Only the generated fixture in greenmail.py is used. No server is started.
import com.icegreen.greenmail.Managers;
import com.icegreen.greenmail.imap.ImapRequestHandler;
import com.icegreen.greenmail.imap.ImapSessionImpl;
import jakarta.mail.Flags;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import java.io.*;
import java.util.*;

class GreenMailMemory {
    public static void main(String[] args) throws Exception {
        var output = new DataOutputStream(System.out);
        System.setOut(System.err);
        var managers = new Managers();
        var users = managers.getUserManager();
        var owner = users.createUser("owner@example.org", "owner@example.org", "test-pass");
        var host = managers.getImapHostManager();
        var session = new ImapSessionImpl(host, users, null, "127.0.0.1");
        var handler = new ImapRequestHandler();
        var mime = Session.getInstance(new Properties());
        var seed = new ProcessBuilder("python3", "-I", "-B", "-c", """
            import runpy,base64
            g=runpy.run_path("greenmail.py")
            for path,date,flags,msg in g["fixtures"](300):
                print(g["imap_name"](path),int(date.timestamp()),int(bool(flags and "Seen" in flags)),base64.b64encode(msg.as_bytes()).decode())
            """).redirectError(ProcessBuilder.Redirect.INHERIT).start();
        try (var reader = seed.inputReader()) {
            String line;
            while ((line = reader.readLine()) != null) {
                var values = line.split(" ");
                var path = values[0];
                var box = host.getFolder(owner, path);
                if (box == null) box = host.createMailbox(owner, path);
                var bytes = Base64.getDecoder().decode(values[3]);
                var msg = new MimeMessage(mime, new ByteArrayInputStream(bytes));
                var flags = values[2].equals("1") ? new Flags(Flags.Flag.SEEN) : new Flags();
                box.appendMessage(msg, flags, new Date(Long.parseLong(values[1]) * 1000));
            }
        }
        if (seed.waitFor() != 0) throw new IOException("시드 생성 실패");
        var input = new BufferedInputStream(System.in);
        while (true) {
            var response = new ByteArrayOutputStream();
            if (!handler.handleRequest(input, response, session)) break;
            output.writeInt(response.size());
            response.writeTo(output);
            output.flush();
        }
    }
}
