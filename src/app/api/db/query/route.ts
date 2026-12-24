import { NextRequest, NextResponse } from 'next/server';
import { AllowedSchema, QueryPayload, executeLocalQuery, executeLocalRpc } from '@/lib/query-executor';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    if (body.type === 'rpc') {
      const result = await executeLocalRpc(
        (body.schema || 'public') as AllowedSchema,
        body.fn,
        body.args || {}
      );
      return NextResponse.json(result, { status: result.error ? 400 : 200 });
    }

    const result = await executeLocalQuery(body as QueryPayload);
    return NextResponse.json(result, { status: result.error ? 400 : 200 });
  } catch (err: unknown) {
    const e = err as { message?: string };
    return NextResponse.json(
      { data: null, error: { message: e.message || 'Query API error' } },
      { status: 500 }
    );
  }
}
