import { esc } from "./esc.ts";
import { selectMenuHtml, type SelectOption } from "./ui/select-menu.ts";

type Template = { name: string; path: string };
type Project = { path: string; workspace: string };

export function filterLibraryTemplates(templates: readonly Template[], query: string): Template[] {
  const search = query.trim().toLocaleLowerCase();
  return templates.filter(({ name, path }) =>
    name.toLocaleLowerCase().includes(search) || path.toLocaleLowerCase().includes(search));
}

const paths = (choices: readonly string[]): SelectOption[] =>
  choices.map(path => ({ value: path, label: path }));

const namePattern = String.raw`(?!\.{1,2}$)[^\/\\]+`;

const nameInput = (label: string) => `<label class="resource-library-sample-label">${label}
  <input class="field" name="name" type="text" spellcheck="false" style="max-inline-size: 100%" required
    pattern="${namePattern}" title="フォルダ名を一つ入力してください"></label>`;

export function templateRegistrationForm(projects: readonly Project[], shared: string | null): string {
  const heading = "<h4>テンプレートを登録</h4>";
  if (!shared) return heading + "<p>先に共有ライブラリのフォルダを選ぶか作ってください。</p>";
  if (!projects.length) return heading + "<p>登録済みワークスペースに Golem プロジェクトがありません。</p>";
  return `${heading}
    <form data-template-action="register">
      <label class="resource-library-sample-label">コピー元のプロジェクト
        ${selectMenuHtml({
          name: "source",
          required: true,
          attrs: 'style="max-inline-size: 100%"',
          options: [
            { value: "", label: "プロジェクトを選択" },
            ...paths(projects.map(project => project.path)),
          ],
        })}
      </label>
      ${nameInput("テンプレート名")}
      <p><button type="submit">テンプレートを登録</button></p>
    </form>`;
}

export function templateCreationForm(template: Template | null, workspaces: readonly string[]): string {
  if (!template) return "<p>テンプレートを選択してください。</p>";
  const heading = `<h4>このテンプレートから作成</h4>
    <p><strong>${esc(template.name)}</strong><br><code>${esc(template.path)}</code></p>`;
  if (!workspaces.length) return heading + "<p>先に作成先のワークスペースを登録してください。</p>";
  return `${heading}
    <form data-template-action="create">
      <label class="resource-library-sample-label">作成先のワークスペース
        ${selectMenuHtml({
          name: "workspace",
          required: true,
          attrs: 'style="max-inline-size: 100%"',
          options: [
            { value: "", label: "ワークスペースを選択" },
            ...paths(workspaces),
          ],
        })}
      </label>
      ${nameInput("新しいフォルダ名")}
      <p><button type="submit">プロジェクトを作成</button></p>
    </form>`;
}
