// src/app/page.tsx — Redirect ke login
import { redirect } from 'next/navigation';

export default function Home() {
  redirect('/login');
}
