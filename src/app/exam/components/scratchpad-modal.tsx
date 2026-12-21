'use client';

import { useEffect, useRef, useState, type MouseEvent, type TouchEvent } from 'react';

export default function ScratchpadModal({ onClose }: { onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [color, setColor] = useState('#1e293b');
  const [isEraser, setIsEraser] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * (window.devicePixelRatio || 1);
    canvas.height = rect.height * (window.devicePixelRatio || 1);
    ctx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  const getPos = (e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    if ('touches' in e && e.touches.length > 0) {
      return {
        x: e.touches[0].clientX - rect.left,
        y: e.touches[0].clientY - rect.top,
      };
    }
    const mouse = e as MouseEvent<HTMLCanvasElement>;
    return {
      x: mouse.clientX - rect.left,
      y: mouse.clientY - rect.top,
    };
  };

  const startDrawing = (e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.strokeStyle = isEraser ? '#ffffff' : color;
    ctx.lineWidth = isEraser ? 24 : 3;
    setIsDrawing(true);
  };

  const draw = (e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-xs fade-in">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col h-[78vh] sm:h-[82vh] overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between px-3 sm:px-4 py-2.5 sm:py-3 border-b border-slate-100 bg-slate-50">
          <div className="flex items-center gap-2">
            <i className="fas fa-pencil-alt text-amber-500" />
            <h3 className="font-bold text-slate-800 text-sm sm:text-base font-heading">Coretan / Scratchpad</h3>
          </div>
          <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
            <button
              onClick={() => { setIsEraser(false); setColor('#1e293b'); }}
              className={`w-6 h-6 rounded-full border-2 ${!isEraser && color === '#1e293b' ? 'ring-2 ring-blue-500 scale-110' : ''}`}
              style={{ background: '#1e293b' }}
              title="Hitam"
            />
            <button
              onClick={() => { setIsEraser(false); setColor('#297bbf'); }}
              className={`w-6 h-6 rounded-full border-2 ${!isEraser && color === '#297bbf' ? 'ring-2 ring-blue-500 scale-110' : ''}`}
              style={{ background: '#297bbf' }}
              title="Biru"
            />
            <button
              onClick={() => { setIsEraser(false); setColor('#dc2626'); }}
              className={`w-6 h-6 rounded-full border-2 ${!isEraser && color === '#dc2626' ? 'ring-2 ring-blue-500 scale-110' : ''}`}
              style={{ background: '#dc2626' }}
              title="Merah"
            />
            <button
              onClick={() => setIsEraser(true)}
              className={`px-2 py-1 text-xs font-semibold rounded-lg border transition-all ${isEraser ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
              title="Penghapus"
            >
              <i className="fas fa-eraser mr-1" /> Hapus
            </button>
            <button
              onClick={clearCanvas}
              className="px-2 py-1 text-xs font-semibold rounded-lg border border-red-200 text-red-600 hover:bg-red-50 transition-all"
              title="Bersihkan Semua"
            >
              <i className="fas fa-trash mr-1" /> Reset
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 ml-1"
            >
              <i className="fas fa-times text-base" />
            </button>
          </div>
        </div>
        <div className="flex-1 relative bg-white touch-none cursor-crosshair">
          <canvas
            ref={canvasRef}
            onMouseDown={startDrawing}
            onMouseMove={draw}
            onMouseUp={stopDrawing}
            onMouseLeave={stopDrawing}
            onTouchStart={startDrawing}
            onTouchMove={draw}
            onTouchEnd={stopDrawing}
            className="w-full h-full block"
          />
        </div>
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>Gunakan jari atau mouse untuk berhitung/mencoret.</span>
          <button
            onClick={onClose}
            className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
