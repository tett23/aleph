// The texts of the soft proof (docs/adr/0243): what happened, then what to do (docs/adr/0189).

/** Neither the setting nor a shem.wasm beside the shem binary has the soft-proof API. */
export const PROOF_UNAVAILABLE =
  "error[A03058]: 分版を表示できません。使っている shem.wasm に分版の API（shem ADR 0086）がありません。shem ADR 0086 を含む shem の shem.wasm を、shem のバイナリと同じフォルダーに置いてから、もう一度「分版」を押してください";

export const proofMissing = (names: string[]) =>
  `${PROOF_UNAVAILABLE}（足りない関数：${names.slice(0, 3).join("、")}${names.length > 3 ? " ほか" : ""}）`; // ADR 0189: not an error text

export const PROOF_NOT_WASM = "error[A03059]: 分版を表示できません。shem.wasm を WebAssembly として読めませんでした。shem.wasm を置きなおしてから、もう一度「分版」を押してください";

/** shem could not separate with the PDF's output intent; the reason comes from shem. */
export const intentFailed = (reason: string) =>
  `error[A03060]: PDF の出力インテントで分版できませんでした（${reason}）。「印刷条件を選ぶ」で ICC プロファイルを選ぶか、「通常表示に戻る」を押してください`;

/** The ink readout (docs/adr/0323) has no print condition to pick, so it points to 「分版」. */
export const readoutIntentFailed = (reason: string) =>
  `error[A03061]: PDF の出力インテントで分版できませんでした（${reason}）。「分版」で印刷条件を選んで確かめてください`;

export const READOUT_NO_PDF = "error[A03062]: インキ量を出せません。分版する PDF を開けませんでした。組みなおしてから、もう一度ページを指してください";

/** shem could not draw the plates with these settings; the reason comes from shem. */
export const drawFailed = (reason: string) =>
  `error[A03202]: 分版を描けませんでした。設定を変えるか、「通常表示に戻る」を押してください（${reason}）`;

/** The Worker of 「分版」 ended before it answered (docs/adr/0325). */
export const proofStopped = (reason: string) =>
  `error[A03063]: 分版の処理が途中で止まったため、分版を表示できません。「通常表示に戻る」を押してから、もう一度「分版」を押してください（${reason}）`;

export const profileFailed = (reason: string) =>
  `error[A03064]: 選んだ印刷条件で分版できませんでした（${reason}）。別の CMYK の ICC プロファイルを選ぶか、「通常表示に戻る」を押してください`;

export const P3_UNAVAILABLE = "この画面では Display P3 を使えません（画面かブラウザーの描画が P3 に対応していません）。sRGB で確かめてください"; // ADR 0189: not an error text

export const WEBGL_UNAVAILABLE = "WebGL2 を使えないため概算の表示を出せません。確定の表示が出るまでお待ちください"; // ADR 0189: not an error text

export const SAVE_UNCONFIRMED = "まだ確定していないため保存できません。「確定」と出てから保存してください"; // ADR 0189: not an error text

export const CONTEXT_LOST = "GPU の描画が途切れたため、もう一度描いています。「確定」と出てから保存してください"; // ADR 0189: not an error text

export const COLOR_BOOK = "名前は色見本帳のものですが、公式の色票とは照合していません"; // ADR 0189: not an error text

export const APPROXIMATE_SPOT = "特色は代替色による近似表示です"; // ADR 0189: not an error text

/** shem.wasm lacks the 3D book preview API (shem ADR 0111, Aleph ADR 0285). */
export const BOOK_3D_UNAVAILABLE =
  "error[A03065]: 製本 3D を表示できません。使っている shem.wasm に製本プレビューの API（shem ADR 0111）がありません。shem ADR 0111 に対応した shem.wasm を、shem のバイナリと同じフォルダーに置いてから、もう一度「製本 3D」を押してください";

export const book3dMissing = (names: string[]) =>
  `${BOOK_3D_UNAVAILABLE}（足りない関数：${names.slice(0, 3).join("、")}${names.length > 3 ? " ほか" : ""}）`; // ADR 0189: not an error text

export const BOOK_3D_NOT_WASM =
  "error[A03066]: 製本 3D を表示できません。shem.wasm を WebAssembly として読めませんでした。shem.wasm を置きなおしてから、もう一度「製本 3D」を押してください";

export const PAPER_COLOR_UNAVAILABLE =
  "error[A03067]: 明示の紙白指定を使えません。使っている shem.wasm に用紙色拡張がありません。shem ADR 0110 に対応した shem.wasm に置き換えてください";
