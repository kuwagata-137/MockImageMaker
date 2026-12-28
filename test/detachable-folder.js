'use strict';
// 試験で、データの保存先のフォルダが「見つからない」「接続が切れた」「戻った」状態を作る。
// 保存先を、実際のフォルダ real を指すジャンクション dir にし、detach() でジャンクションだけを削除し、attach() で作り直す。
// フォルダの名前を変えて代える作りにはしない。Windows では、中のファイルを 1 つでもほかのソフト（ウイルス対策・索引の作成など）が
// 開いていると、フォルダの名前の変更が EPERM になり、試験が時々失敗する。ジャンクションの削除は、中のファイルが開かれていても失敗しない。

const fs = require('fs');

function detachableFolder(dir, real) {
  fs.mkdirSync(real, { recursive: true });
  const attach = () => fs.symlinkSync(real, dir, 'junction');
  attach();
  return { attach, detach: () => fs.unlinkSync(dir) };
}

module.exports = { detachableFolder };
