import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json(
    {
      success: false,
      message: 'Fitur Analisis Butir Soal telah dinonaktifkan dan datanya dibersihkan.',
    },
    { status: 410 }
  );
}
