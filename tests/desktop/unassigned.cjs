const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const path = require('node:path');

// 两条轨道都没有 MIDI 音色声明，一条仅有乐器名，一条连名称也没有。
module.exports = async function verifyUnassigned({ profile, selectFile, run, click, wait, key }) {
  const file = path.join(profile, '未指定音色.musicxml');
  const part = id => `<part id="${id}"><measure number="1">
    <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
    <direction><sound tempo="120"/></direction>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>
  </measure></part>`;
  writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="4.0"><part-list>
      <score-part id="P1"><part-name>Guitar</part-name></score-part>
      <score-part id="P2"><part-name></part-name></score-part>
    </part-list>${part('P1')}${part('P2')}</score-partwise>`);
  selectFile(file);
  await key('n');
  await wait('document.querySelector(".empty-stage-actions .import-score")');
  await click('.empty-stage-actions .import-score');
  await wait('document.querySelector(".inspector-panel button.alert-warn")?.innerText.includes("2 条轨道")');
  await click('.inspector-panel button.alert-warn');
  await wait('document.querySelectorAll(".bank-picker button").length === 2');
  assert.equal(await run('[...document.querySelectorAll(".bank-picker button")].every(b => b.innerText.includes("未绑定"))'), true);
  await click('.bank-picker button');
  const preset = '.bank-preset .btn-primary';
  await wait('document.querySelector(".bank-preset .btn-primary")');
  await click(preset);
  await wait('document.querySelector(".bank-picker button").innerText.includes("手动")');
  assert.equal(await run('document.querySelectorAll(".bank-picker button")[1].innerText.includes("未绑定")'), true);
  await key('z');
  await wait('document.querySelector(".bank-picker button").innerText.includes("未绑定")');
  console.log('只有轨名和没有乐器声明的两轨均未绑定，单轨手动选择与撤销通过');
};
