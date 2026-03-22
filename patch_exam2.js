const fs = require('fs/promises');
const path = require('path');

async function main() {
  const filePath = path.join('src', 'app', 'exam', 'page.tsx');
  const content = await fs.readFile(filePath, 'utf8');

  // Normalize line endings
  const normalized = content.replace(/\r\n/g, '\n');

  // Cari dengan regex yang fleksibel terhadap whitespace
  const searchPattern = /<div className="bg-white border-b border-slate-100">\s*<div className="max-w-7xl mx-auto px-4 py-2 flex items-center justify-between text-xs text-slate-500">\s*<span><span className="font-bold text-green-600">\{answeredCount\}<\/span>\/{questions\.length} terjawab<\/span>\s*<div className="flex-1 mx-4 bg-slate-100 rounded-full h-2 overflow-hidden">\s*<div className="bg-green-500 h-2 rounded-full transition-all"\s*style=\{\{ width: `\$\{questions\.length \? \(answeredCount \/ questions\.length\) \* 100 : 0\}%` \}\} \/>\s*<\/div>\s*<span>Soal \{currentIdx \+ 1\}\/{questions\.length}<\/span>\s*<\/div>\s*<\/div>/;

  if (searchPattern.test(normalized)) {
    const replacement = `      {/* Progress + Grid Navigasi UNBK Style */}
      <div className="bg-white border-b border-slate-200 sticky top-[57px] z-20">
        <div className="max-w-7xl mx-auto px-4 pt-2 flex items-center justify-between text-xs text-slate-500">
          <span><span className="font-bold text-green-600">{answeredCount}</span>/{questions.length} terjawab</span>
          <div className="flex-1 mx-4 bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div className="bg-green-500 h-1.5 rounded-full transition-all"
              style={{ width: \`\${questions.length ? (answeredCount / questions.length) * 100 : 0}%\` }} />
          </div>
          <span>Soal {currentIdx + 1}/{questions.length}</span>
        </div>
        <div className="max-w-7xl mx-auto px-4 py-2 overflow-x-auto">
          <div className="flex gap-1.5 min-w-max">
            {questions.map((qs, idx) => {
              const isAnswered = answersRef.current[qs.question_id] !== undefined && answersRef.current[qs.question_id] !== '';
              const isFlagged  = flagged.has(qs.question_id);
              const isCurrent  = idx === currentIdx;
              return (
                <button key={qs.question_id}
                  onClick={() => setCurrentIdx(idx)}
                  className={\`w-8 h-8 rounded-lg text-xs font-bold flex-shrink-0 transition-all border-2
                    \${isCurrent  ? 'bg-blue-500 text-white border-blue-500 scale-110 shadow-md'
                    : isFlagged  ? 'bg-amber-400 text-white border-amber-400'
                    : isAnswered ? 'bg-green-500 text-white border-green-500'
                    :              'bg-white text-slate-500 border-slate-200 hover:border-blue-300'}\`}>
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 pb-1.5 flex items-center gap-4 text-xs text-slate-400">
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-green-500 inline-block" />Dijawab</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-amber-400 inline-block" />Ditandai</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-blue-500 inline-block" />Sekarang</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border-2 border-slate-200 inline-block" />Belum</span>
        </div>
      </div>`;

    const result = normalized.replace(searchPattern, replacement);
    await fs.writeFile(filePath, result, 'utf8');
    console.log('BERHASIL - grid navigasi UNBK ditambahkan!');
  } else {
    // Debug: tampilkan baris sekitar kata kunci
    const lines = normalized.split('\n');
    const idx = lines.findIndex((l) => l.includes('border-slate-100') && l.includes('bg-white'));
    console.log('GAGAL. Baris ditemukan di index:', idx);
    if (idx >= 0) console.log('Isi baris:', JSON.stringify(lines[idx]));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
