import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Offline pages contain no accounts or credentials. The mailbox uses the same
// accessible labels as Outlook, including an ordinary row with a Flag action.
const mailbox = `<!doctype html>
<main>
 <div role="listbox" aria-label="Message list">
  <div role="option" data-item-id="guide">
   <span data-testid="message-sender">Course Office</span>
   <span data-testid="message-subject">Tutorial registration</span>
   <time datetime="2026-04-02T12:00:00Z">April 2</time>
   <span data-testid="message-preview">Choose a group</span>
   <button aria-label="Unflag">★</button>
  </div>
  <div role="option" data-item-id="books">
   <span data-testid="message-sender">Library</span>
   <span data-testid="message-subject">New books</span>
   <time datetime="2026-04-01T12:00:00Z">April 1</time>
   <span data-testid="message-preview">Explore the new collection</span>
   <button aria-label="Flag">☆</button>
  </div>
 </div>
 <section aria-label="Reading Pane" hidden>
  <h1></h1>
  <article aria-label="Message body"></article>
 </section>
</main>
<script>
  for (const row of document.querySelectorAll('[role="option"]')) row.onclick = () => {
    history.pushState(null, '', '/mail/id/' + row.dataset.itemId);
    document.querySelector('section').hidden = false;
    document.querySelector('h1').textContent = row.querySelector('[data-testid="message-subject"]').textContent;
    const body = document.querySelector('article');
    body.dataset.itemId = row.dataset.itemId;
    body.textContent = document.body.dataset.messagesAvailable !== 'yes' ? '' : row.dataset.itemId === 'guide'
      ? 'Please choose a group on Canvas by Friday.' : 'The new collection is in the library.';
  };
</script>`;

export async function checkOutlook({ session, win, run, api, waitFor, viewFor, profile }) {
  const box = session.fromPartition("outlook");
  const header = session.fromPartition("outlook-bar");
  let blocked = true;
  let unexpected = 0;
  box.protocol.handle("https", req => {
    const url = new URL(req.url);
    const html = body => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    switch (url.hostname) {
      case "outlook.office.com":
        return html(blocked ? '<script>location.replace("https://outlook.office.com.invalid/mail/")</script>'
          : '<script>location.replace("https://login.microsoftonline.com/?fixture=private")</script>');
      case "login.microsoftonline.com":
        return html('<a id="verify" href="https://outlook.cloud.microsoft/mail/">Finish offline verification</a>');
      case "outlook.cloud.microsoft": return html(mailbox);
      default: unexpected++; return new Response(null, { status: 403 });
    }
  });

  const ready = selector => waitFor(`!!document.querySelector(${JSON.stringify(selector + ":not(:disabled)")})`);
  async function click(selector) {
    await ready(selector);
    await run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }
  const bar = code => viewFor(header).contents.executeJavaScript(code);
  const page = code => viewFor(box).contents.executeJavaScript(code);
  const back = () => bar("document.querySelector('#back').click()");
  const verifying = () => waitFor(async () => viewFor(header)?.visible &&
    await bar('document.querySelector("#origin")?.textContent') === "https://login.microsoftonline.com",
    "Outlook verification with origin shown and parameters hidden");
  const status = async () => (await api("integrations/status")).outlook;
  const library = async () => (await api("mail-reader/state")).mails;

  await run("location.hash = '#settings?outlook=1'");
  await ready(".desktop-outlook-login");
  assert.equal((await status()).configured, false);
  assert.equal(await run("fetch('/api/desktop/outlook-web',{method:'POST'}).then(r=>r.json()).then(d=>d.code)"), "OUTLOOK_REDIRECT");
  assert.equal(unexpected, 0);
  blocked = false;
  await click(".desktop-outlook-login");
  await verifying();
  assert.equal(await page("typeof require"), "undefined");
  await back();
  await waitFor(() => !viewFor(box), "sign-in canceled");
  assert.equal((await status()).configured, false);
  await click(".desktop-outlook-login");
  await verifying();
  await page("document.querySelector('#verify').click()");
  await ready(".desktop-outlook-show");
  assert.equal(viewFor(box).visible, false);
  assert.equal((await status()).configured, true);
  const priority = await api("outlook/sync?refresh=1");
  assert.equal(priority.mails.length, 1);
  assert.equal(priority.mails[0].subject, "Tutorial registration");
  assert.equal(priority.mails[0].flagged, true);
  assert.equal((await library()).length, 0, "sign-in alone does not collect mail into the library");

  await run("location.hash = '#mail-reader'");
  await click(".mr-scan .btn");
  await waitFor("document.querySelectorAll('.mr-source').length === 2", "preview list");
  const previews = await library();
  assert.ok(previews.every(mail => mail.coverage === "preview" && !mail.body));
  const guide = previews.find(mail => mail.title === "Tutorial registration");
  // The list arrived before the message bodies. Now let the next open retrieve
  // a body from the synthetic mailbox and verify that it stays inside PolyFlow.
  await page("document.body.dataset.messagesAvailable = 'yes'");
  await click("#reader-mail-" + guide.id + " .mr-source-link");
  await waitFor("document.querySelector('.mr-message-body')?.textContent === 'Please choose a group on Canvas by Friday.'", "verified in-app full message");
  assert.equal(await run("new URLSearchParams(location.hash.split('?')[1]).get('mail')"), guide.id);
  assert.equal(await run("document.querySelector('#mr-message-subject').textContent"), guide.title);
  assert.equal(viewFor(box).visible, false, "reading the full message does not show the Outlook window");
  assert.ok((await library()).some(mail => mail.id === guide.id && mail.coverage === "body" && mail.bodyComplete));
  const outlookButton = "Array.from(document.querySelectorAll('.mr-message-foot button:not(:disabled)')).find(b => /在 Outlook 中打开|Open in Outlook/i.test(b.textContent))";
  await waitFor("!!(" + outlookButton + ")", "explicit Outlook action in the message footer");
  await run("(" + outlookButton + ").click()");
  await waitFor(() => viewFor(box)?.visible && viewFor(box).contents.getURL().endsWith("/id/guide"), "original in Outlook");
  await back();
  await waitFor(() => !viewFor(box).visible, "back from original");
  assert.equal(await run("document.querySelector('#mr-message-subject')?.textContent"), guide.title);
  await click(".mr-detail-back");
  await waitFor("!document.querySelector('[data-mail-detail]')", "back to reader library");
  await click(".desktop-outlook-show");
  await waitFor(() => viewFor(box)?.visible, "show connected mailbox");
  await page("document.querySelector('[data-item-id=books]').click()");
  await back();
  await waitFor(() => !viewFor(box).visible, "back to Mail Reader");
  await click(".mr-current");
  await waitFor(async () => (await library()).some(mail =>
    mail.title === "New books" && mail.coverage === "body" && mail.body === "The new collection is in the library."
  ), "collect only the selected body");
  await delay(400);
  writeFileSync(join(profile, "outlook.png"), (await win.webContents.capturePage()).resize({ width: 1120 }).toPNG());
  await run("location.hash = '#settings?outlook=1'");
  await click(".desktop-outlook-disconnect");
  await waitFor(() => !viewFor(box), "disconnect closes mailbox");
  await ready(".desktop-outlook-login");
  assert.equal((await status()).configured, false);
  assert.equal((await api("integrations/status")).canvas.configured, true);
  assert.equal(unexpected, 0);
  console.log("PASS Outlook restricted sign-in, cancel, priority, preview to full text, explicit locate, return, show, body, disconnect");
}
