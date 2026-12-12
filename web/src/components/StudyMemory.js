import { computed, nextTick, onMounted, ref, watch } from "vue";
import Icon from "./Icon.js";
import { state } from "../store.js";
import { makeTranslator } from "../i18n.js";
import { studyMemory as memory, loadStudyMemory, saveStudyMemory } from "../studyMemory.js";

const kinds = { goal: ["学习目标", "Goal"], preference: ["学习偏好", "Preference"], note: ["笔记", "Note"] };
const errors = {
  conflict: ["记忆已在其他窗口更新，请重新载入。", "Memories changed elsewhere. Reload to review the changes."],
  load: ["暂时无法载入学习记忆。", "Could not load study memory."],
  save: ["未能确认保存结果，请重新载入后核对。", "Save not confirmed. Reload to check your changes."]
};
const same = (a, b) => a && b && ["id", "kind", "text", "courseId", "share"].every(key => a[key] === b[key]);

export default {
  name: "StudyMemory", components: { Icon },
  props: { draft: { type: String, default: "" } },
  emits: ["close", "saved", "material"],
  setup(props, { emit }) {
    const t = (zh, en) => state.preferences.language === "en" ? en : zh;
    const translate = makeTranslator(state);
    const courseNames = computed(() => new Map(state.courses.filter(c => c.id != null).map(c =>
      [String(c.id), [c.code, translate(c.name)].filter(Boolean).join(" · ") || String(c.id)])));
    const unavailable = () => t("暂不可用的课程", "Course unavailable");
    const editing = ref(null), original = ref(null), source = ref("");
    const removing = ref(""), notice = ref(""), field = ref(null), body = ref(null), addButton = ref(null);
    const blocked = computed(() => memory.busy || memory.revision < 0 || ["load", "conflict"].includes(memory.error));
    const limit = computed(() => memory.items.length >= 100);
    const current = computed(() => editing.value && memory.items.find(item => item.id === editing.value.id));
    const changed = computed(() => original.value && !same(original.value, current.value));
    const canSave = computed(() => !blocked.value && editing.value?.text.trim() && editing.value.text.length <= 500 &&
      (!limit.value || !!current.value));
    const errorText = computed(() => memory.error ? t(...errors[memory.error]) : "");
    const label = kind => t(...kinds[kind]);
    const courseName = id => courseNames.value.get(id) || unavailable();
    const progress = row => [
      row.course && translate(row.course),
      row.hasNote && t("有笔记", "Notes"),
      row.answered > 0 && row.language && (row.language === "en" ? t("英文自测", "English quiz") : t("中文自测", "Chinese quiz")),
      row.answered > 0 && t("已答 " + row.answered + "/" + row.total, row.answered + "/" + row.total + " answered"),
      row.wrong > 0 && t("错 " + row.wrong + " 题", row.wrong + " incorrect")
    ].filter(Boolean).join(" · ");

    function edit(item = null, text = "") {
      removing.value = notice.value = "";
      source.value = text;
      original.value = item;
      const kind = /目标|想拿|希望拿|争取|\b(goal|aim|target)\b/i.test(text) ? "goal" :
        /喜欢|习惯|偏好|每次|\b(prefer|usually|always)\b/i.test(text) ? "preference" : "note";
      editing.value = item ? { ...item } : { id: crypto.randomUUID(), kind, text, courseId: "", share: false };
      nextTick(() => { if (body.value) body.value.scrollTop = 0; field.value?.focus(); });
    }
    function finish(saved = false) {
      if (saved && source.value) emit("saved", source.value);
      source.value = "";
      editing.value = original.value = null;
      if (saved) notice.value = t("已保存记忆。", "Memory saved.");
      nextTick(() => addButton.value?.focus());
    }
    async function save() {
      if (!canSave.value) return;
      const item = { ...editing.value, text: editing.value.text.trim() };
      const items = [item, ...memory.items.filter(row => row.id !== item.id)];
      if (await saveStudyMemory({ items })) finish(true);
    }
    async function remove(id) {
      if (blocked.value || removing.value !== id) return;
      if (await saveStudyMemory({ items: memory.items.filter(item => item.id !== id) })) {
        removing.value = "";
        notice.value = t("已删除记忆。", "Memory deleted.");
      }
    }
    async function toggle(event, item) {
      const input = event.target, share = input.checked;
      const confirmed = () => item ? memory.items.find(row => row.id === item.id)?.share === true : memory.shareLearning;
      if (blocked.value) { input.checked = confirmed(); return; }
      notice.value = removing.value = "";
      const change = item ? { items: memory.items.map(row => row.id === item.id ? { ...row, share } : row) }
        : { shareLearning: share };
      if (await saveStudyMemory(change)) notice.value = t("已更新共享设置。", "Sharing updated.");
      else input.checked = confirmed();
    }
    async function reload() {
      if (!await loadStudyMemory()) return;
      if (editing.value && same(current.value, { ...editing.value, text: editing.value.text.trim() })) finish(true);
    }
    watch(() => memory.revision, revision => {
      removing.value = notice.value = "";
      if (revision < 0 && editing.value) finish();
    }, { flush: "sync" });
    watch(() => memory.revision, revision => {
      if (revision < 0 && !memory.busy && !memory.error) loadStudyMemory();
    });
    onMounted(async () => {
      if (props.draft) edit(null, props.draft);
      await loadStudyMemory();
      if (editing.value) field.value?.focus();
    });
    return { t, translate, memory, courseNames, courseName, unavailable, label, kinds, progress, errorText, editing,
      original, removing, current, changed, canSave, blocked, limit, notice, body, field, addButton,
      edit, finish, save, remove, toggle, reload };
  },
  template: `
    <section class="study-memory" aria-labelledby="study-memory-title">
      <div class="study-memory-head">
        <button type="button" @click="editing ? finish() : $emit('close')" :disabled="editing && memory.busy">
          <Icon name="left" :size="15"/>{{ editing ? t('返回','Back') : t('返回对话','Chat') }}
        </button>
        <h3 id="study-memory-title">{{ editing ? (original ? t('编辑记忆','Edit memory') : t('新增记忆','New memory')) : t('学习记忆','Study memory') }}</h3>
        <button v-if="!editing" type="button" ref="addButton" class="study-memory-primary" @click="edit()" :disabled="blocked || limit">
          <Icon name="plus" :size="15"/>{{ t('新增','Add') }}
        </button>
      </div>
      <div class="study-memory-error" v-if="errorText" role="alert">
        <span>{{ errorText }}</span><button type="button" :disabled="memory.busy" @click="reload">{{ t('重新载入','Reload') }}</button>
      </div>
      <div class="study-memory-body" ref="body">
        <p v-if="memory.busy && memory.revision < 0" role="status">{{ t('正在载入记忆…','Loading memories…') }}</p>
        <form v-if="editing" @submit.prevent="save" class="study-memory-form">
          <div class="study-memory-fields">
            <label>{{ t('类别','Type') }}
              <select v-model="editing.kind" :disabled="memory.busy">
                <option v-for="(_,kind) in kinds" :value="kind" :key="kind">{{ label(kind) }}</option>
              </select>
            </label>
            <label>{{ t('关联课程','Course') }}
              <select v-model="editing.courseId" :disabled="memory.busy">
                <option value="">{{ t('不限课程','All courses') }}</option>
                <option v-if="editing.courseId && !courseNames.has(editing.courseId)" :value="editing.courseId">{{ unavailable() }}</option>
                <option v-for="[id,name] in courseNames" :value="id" :key="id">{{ name }}</option>
              </select>
            </label>
          </div>
          <label>{{ t('记忆内容','Memory') }}
            <textarea ref="field" rows="5" maxlength="500" required :disabled="memory.busy" v-model="editing.text"
              :placeholder="t('例如，每次复习 25 分钟，先练错题。','For example, I like 25-minute sessions starting with missed questions.')"></textarea>
          </label>
          <small class="study-memory-count" :class="{over:editing.text.length > 500}">{{ editing.text.length }} / 500</small>
          <label class="study-memory-check"><input type="checkbox" v-model="editing.share" :disabled="memory.busy">
            {{ t('允许提问时将这条记忆发给 DeepSeek','Allow this memory to be sent to DeepSeek when I ask a question') }}
          </label>
          <p v-if="!editing.share">{{ t('仅存入工作台，助手不会主动引用这条记忆。','Saved in your workspace. The assistant will not retrieve this memory.') }}</p>
          <p v-if="changed" class="study-memory-warning" role="alert">{{ current
            ? t('这条记忆有新版本。保存将替换以下内容。','Saving will replace this newer version.') + ' ' + current.text
            : t('这条记忆已被删除。保存将重新添加。','This memory was deleted. Saving will add it again.') }}</p>
          <p v-if="limit && !current" class="study-memory-warning">{{ t('已达 100 条上限，请先删除旧记忆。','Limit of 100 reached. Delete a memory first.') }}</p>
          <div class="study-memory-actions">
            <button type="button" :disabled="memory.busy" @click="finish()">{{ t('取消','Cancel') }}</button>
            <button type="submit" :disabled="!canSave" class="study-memory-primary"><Icon name="check" :size="15"/>
              {{ changed ? t('确认保存','Confirm save') : t('保存记忆','Save memory') }}
            </button>
          </div>
        </form>
        <template v-else-if="memory.revision >= 0">
          <p v-if="notice && !memory.error" role="status" class="study-memory-notice">{{ notice }}</p>
          <h4>{{ t('我的记忆','My memories') }} <small>{{ memory.items.length }} / 100</small></h4>
          <p v-if="!memory.items.length">{{ t('添加学习目标、偏好或笔记。每条记忆都可以单独决定是否分享给 DeepSeek。','Add a goal, preference or note. You choose which memories to share with DeepSeek.') }}</p>
          <ul class="study-memory-list" v-else>
            <li v-for="item in memory.items" :key="item.id">
              <div class="study-memory-meta">
                <span>{{ label(item.kind) }}</span>
                <small v-if="item.courseId">{{ courseName(item.courseId) }}</small>
              </div>
              <div class="study-memory-text">{{ item.text }}</div>
              <div class="study-memory-actions" v-if="removing === item.id">
                <span>{{ t('删除这条记忆？','Delete this memory?') }}</span>
                <button type="button" :disabled="blocked" @click="removing=''">{{ t('取消','Cancel') }}</button>
                <button type="button" :disabled="blocked" class="study-memory-primary" @click="remove(item.id)">{{ t('确认删除','Delete') }}</button>
              </div>
              <div class="study-memory-actions" v-else>
                <label class="study-memory-check">
                  <input type="checkbox" :checked="item.share" :disabled="blocked" @change="toggle($event,item)">
                  {{ t('允许发给 DeepSeek','Share with DeepSeek') }}
                </label>
                <button type="button" @click="edit(item)" :disabled="blocked" :aria-label="t('编辑 ','Edit ')+item.text" :title="t('编辑','Edit')"><Icon name="edit" :size="15"/></button>
                <button type="button" @click="removing=item.id" :disabled="blocked" :aria-label="t('删除 ','Delete ')+item.text" :title="t('删除','Delete')"><Icon name="trash" :size="15"/></button>
              </div>
            </li>
          </ul>
          <div class="study-memory-learning">
            <h4>{{ t('课件笔记与自测','Notes and practice') }} <small>{{ memory.learning.length }}</small></h4>
            <label class="study-memory-check">
              <input type="checkbox" :checked="memory.shareLearning" :disabled="blocked" @change="toggle($event)">
              {{ t('允许提问时将相关笔记和错题发给 DeepSeek','Allow relevant notes and practice mistakes to be sent to DeepSeek when I ask a question') }}
            </label>
            <p v-if="!memory.learning.length">{{ t('在课件中记笔记或做自测，进度会出现在这里。','Take notes or try a practice quiz in a course file to see your progress here.') }}</p>
            <template v-else>
              <p>{{ t('打开原课件可修改笔记、重练或清除作答记录。','Open the file to edit notes, retry questions or clear your answers.') }}</p>
              <button type="button" class="study-memory-file" v-for="row in memory.learning" :key="row.id" @click="$emit('material',row.id)">
                <Icon name="file" :size="16"/><span>{{ translate(row.title) }}<small>{{ progress(row) }}</small></span><Icon name="chevron" :size="14"/>
              </button>
            </template>
          </div>
        </template>
        <p class="study-memory-privacy"><Icon name="lock" :size="14"/>{{ t(
          '记忆与对话分开保存。删除记忆或关闭共享后，旧对话中的文字仍会保留。可另行清空对话。',
          'Deleting a memory or turning off sharing keeps previous chats intact. You can clear chats separately.') }}</p>
      </div>
    </section>`
};
