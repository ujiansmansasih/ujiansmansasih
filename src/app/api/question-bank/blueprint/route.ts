import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      message: 'Fitur Blueprint Soal telah dinonaktifkan dan datanya dibersihkan.',
    },
    { status: 410 }
  );
}
