import { createDroneAudio } from "./src/campus/campusDroneAudio.js";

export function bindWelcomeSound() {
  const audio = createDroneAudio(window);
  const button = document.getElementById("welcome-sound");
  button.disabled = !audio.available;

  function render() {
    button.setAttribute("aria-pressed", String(audio.available && !audio.muted));
    button.title = !audio.available ? "音效不可用" : audio.muted ? "开启校园音效" : "关闭校园音效";
  }

  button.addEventListener("click", () => {
    audio.toggle();
    render();
  });
  render();
  return audio;
}
