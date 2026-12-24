import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

const UPLOAD_ROOT = path.join(process.cwd(), 'public', 'uploads');

function safePath(bucket: string, relPath: string): string {
  const cleanBucket = bucket.replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanRel = relPath.replace(/\.\./g, '').replace(/^\/+/, '');
  const full = path.join(UPLOAD_ROOT, cleanBucket, cleanRel);
  if (!full.startsWith(UPLOAD_ROOT)) {
    throw new Error('Invalid upload path');
  }
  return full;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const bucket = String(formData.get('bucket') || 'default');
    const filePath = String(formData.get('path') || `${Date.now()}.bin`);
    const file = formData.get('file');

    if (!(file instanceof Blob)) {
      return NextResponse.json({ data: null, error: { message: 'Missing file' } }, { status: 400 });
    }

    const dest = safePath(bucket, filePath);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(dest, buffer);

    const publicUrl = `/uploads/${bucket.replace(/[^a-zA-Z0-9_-]/g, '')}/${filePath.replace(/\.\./g, '').replace(/^\/+/, '')}`;
    return NextResponse.json({ data: { path: filePath, publicUrl }, error: null });
  } catch (err: unknown) {
    const e = err as { message?: string };
    return NextResponse.json({ data: null, error: { message: e.message || 'Upload error' } }, { status: 500 });
  }
}

export async function GET() {
  try {
    await fs.mkdir(UPLOAD_ROOT, { recursive: true });
    const entries = await fs.readdir(UPLOAD_ROOT, { withFileTypes: true });
    const buckets = entries.filter((e) => e.isDirectory()).map((e) => ({ id: e.name, name: e.name, public: true }));
    return NextResponse.json({ data: buckets, error: null });
  } catch (err: unknown) {
    const e = err as { message?: string };
    return NextResponse.json({ data: [], error: { message: e.message || 'Storage error' } }, { status: 500 });
  }
}
