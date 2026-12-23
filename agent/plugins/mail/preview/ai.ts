// Drive the real panel. The offline adapter replies in place of the hub.
export function showDemo() {
  const questions = ["최근 받은 메일 두 통 요약해줘", "두 통 모두 보관해줘"];
  let stage = 0;
  const observer = new MutationObserver(() => {
    const input = document.querySelector<HTMLTextAreaElement>(".ai-input textarea");
    if (!input || !document.querySelector("article") || !document.querySelector("[data-folder]")) return;
    if (!stage) {
      stage++;
      document.querySelector<HTMLButtonElement>(".ai-toggle")?.click();
      return;
    }
    if (document.querySelector(".mail-ai[aria-hidden=true]") || !document.querySelector('.ai-input [aria-label="보내기"]')) return;
    if (stage === 2 && !document.querySelector(".ai-answer")) return;
    const question = questions[stage++ - 1];
    if (stage === 3) observer.disconnect();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, question);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  observer.observe(document.body, { childList: true, attributes: true, subtree: true });
  return () => observer.disconnect();
}
