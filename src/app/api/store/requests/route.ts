import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { supabaseIdktAdmin } from '@/lib/supabaseIdkt';
import { getUserFromToken } from '@/lib/auth-utils';
import { getVariantCost } from '@/lib/store-variant-utils';
import { logStoreActivity } from '@/lib/store-logger';

const adminCheckCache = new Map<string, { isAdmin: boolean; timestamp: number }>();

async function checkIsAdmin(userId: string) {
  const cached = adminCheckCache.get(userId);
  if (cached && (Date.now() - cached.timestamp < 60000)) {
    return cached.isAdmin;
  }

  const res = await query<{ is_admin: boolean }>(
    `SELECT (
      EXISTS (SELECT 1 FROM sudarshan.store_users WHERE id = $1 AND is_store_admin = true)
      OR EXISTS (
        SELECT 1 FROM sudarshan.profiles
        WHERE id = $1
          AND (role IN (1, 8, 9) OR (roles IS NOT NULL AND roles && ARRAY[1, 8, 9]::integer[]))
      )
    ) AS is_admin`,
    [userId]
  );

  const isAdmin = Boolean(res.rows[0]?.is_admin);
  adminCheckCache.set(userId, { isAdmin, timestamp: Date.now() });
  return isAdmin;
}

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader) return NextResponse.json({ error: "No auth header" }, { status: 401 });

    const user = getUserFromToken(request);
    if (!user || !user.id) return NextResponse.json({ error: "Invalid token" }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('mode'); // 'all', 'pending', 'approved', 'mine'

    const params: unknown[] = [];
    let whereSql = '';

    if (mode === 'mine') {
      params.push(user.id);
      whereSql = 'WHERE r.user_id = $1';
    } else {
      if (!(await checkIsAdmin(user.id))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (mode === 'pending') {
        whereSql = "WHERE r.status = 'pending'";
      } else if (mode === 'approved') {
        whereSql = "WHERE r.status = 'approved'";
      }
    }

    const lastIssuedSelect =
      mode === 'pending'
        ? `, (
            SELECT MAX(a.created_at)
            FROM sudarshan.store_requests a
            WHERE a.status = 'approved'
              AND a.user_id = r.user_id
              AND a.item_id = r.item_id
          ) AS last_issued_date`
        : '';

    const sql = `
      SELECT
        r.id, r.user_id, r.item_id, r.quantity, r.selected_variant, r.status, r.created_at,
        i.item_code, i.item_name, i.cost AS item_cost, i.variants AS item_variants,
        u.full_name, u.email, u.temple, u.store_access_level
        ${lastIssuedSelect}
      FROM sudarshan.store_requests r
      LEFT JOIN sudarshan.store_items i ON i.id = r.item_id
      LEFT JOIN sudarshan.store_users u ON u.id = r.user_id
      ${whereSql}
      ORDER BY r.created_at DESC
    `;

    const res = await query<any>(sql, params);
    const data = res.rows.map((row) => ({
      id: row.id,
      user_id: row.user_id,
      item_id: row.item_id,
      quantity: row.quantity,
      selected_variant: row.selected_variant,
      status: row.status,
      created_at: row.created_at,
      store_items: row.item_name
        ? {
            item_code: row.item_code,
            item_name: row.item_name,
            cost: row.item_cost,
            variants: row.item_variants,
          }
        : null,
      store_users: row.email || row.full_name
        ? {
            full_name: row.full_name,
            email: row.email,
            temple: row.temple,
            store_access_level: row.store_access_level,
          }
        : null,
      ...(mode === 'pending' ? { lastIssuedDate: row.last_issued_date || null } : {}),
    }));

    return NextResponse.json(data);
  } catch (err) {
    console.error('[GET /api/store/requests] Error:', err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader) return NextResponse.json({ error: "No auth header" }, { status: 401 });
    
    const user = getUserFromToken(request);
    if (!user || !user.id) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    
    if (!supabaseIdktAdmin) return NextResponse.json({ error: "IDKT DB not configured" }, { status: 500 });

    const body = await request.json();
    const { item_id, quantity, selected_variant, target_user_id, is_guest, guest_name, guest_temple, guest_mobile, request_date, auto_approve, items } = body;

    let requestUserId = user.id;
    const isAdminUser = await checkIsAdmin(user.id);

    // Check admin permissions if submitting for another user or a guest
    if (target_user_id || is_guest) {
      if (!isAdminUser) {
        return NextResponse.json({ error: "Only admins can create requests for other users" }, { status: 403 });
      }

      if (is_guest && guest_name) {
        // Create/upsert a guest user record in store_users
        const guestId = crypto.randomUUID();
        const guestEmail = `${guest_name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString().slice(-4)}@guest.local`;
        
        const { data: newGuest, error: guestErr } = await supabaseIdktAdmin!
          .from('store_users')
          .insert({
            id: guestId,
            full_name: `${guest_name} (Guest)`,
            email: guestEmail,
            temple: guest_temple || "Guest Temple",
            mobile: guest_mobile || "N/A",
            store_access_level: 'internal'
          })
          .select()
          .single();

        if (guestErr) {
          console.error("Error creating guest user:", guestErr);
          return NextResponse.json({ error: "Failed to create guest user record" }, { status: 500 });
        }

        requestUserId = guestId;
      } else if (target_user_id) {
        requestUserId = target_user_id;
      }
    }

    // Batch processing if items array is provided
    if (items && Array.isArray(items) && items.length > 0) {
      const requestedItemIds = items.map((i: any) => i.item_id).filter(Boolean);
      const { data: storeItemsList } = await supabaseIdktAdmin!
        .from('store_items')
        .select('id, item_code, item_name, cost, variants')
        .in('id', requestedItemIds);

      const itemsMap = new Map();
      (storeItemsList || []).forEach((si: any) => itemsMap.set(si.id, si));

      const isAutoApprove = Boolean(auto_approve) && isAdminUser;
      const initialStatus = isAutoApprove ? 'approved' : 'pending';

      const insertPayloads = items.map((cartItem: any) => {
        const storeItem = itemsMap.get(cartItem.item_id);
        const rawVariant = cartItem.selected_variant || "";
        let cleanVar = rawVariant;
        let approvedBy = undefined;
        let source = target_user_id ? "Added by Manager" : (is_guest ? "Guest Entry" : "Self Request");

        if (typeof rawVariant === "string" && rawVariant.startsWith('{') && rawVariant.endsWith('}')) {
          try {
            const parsed = JSON.parse(rawVariant);
            if (parsed && typeof parsed === "object") {
              cleanVar = parsed.variant !== undefined ? parsed.variant : (parsed.label !== undefined ? parsed.label : rawVariant);
              if (parsed.approved_by || parsed.approvedBy) approvedBy = parsed.approved_by || parsed.approvedBy;
              if (parsed.source) source = parsed.source;
            }
          } catch (e) {}
        }

        const unitCost = storeItem ? getVariantCost(cleanVar, storeItem.variants, Number(storeItem.cost) || 0) : 0;
        const variantPayload = JSON.stringify({
          variant: cleanVar,
          snapshot_item_name: storeItem?.item_name || "Item",
          snapshot_item_code: storeItem?.item_code || "",
          snapshot_cost: unitCost,
          approved_by: approvedBy || (isAutoApprove ? (user.email || "Admin") : undefined),
          source: source
        });

        const p: any = {
          user_id: requestUserId,
          item_id: cartItem.item_id,
          quantity: Number(cartItem.quantity) || 1,
          selected_variant: variantPayload,
          status: initialStatus
        };

        if (request_date) {
          const parsedDate = new Date(request_date);
          if (!isNaN(parsedDate.getTime())) {
            const now = new Date();
            parsedDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
            p.created_at = parsedDate.toISOString();
          }
        }
        return p;
      });

      const { data: createdRows, error: insertError } = await supabaseIdktAdmin!
        .from('store_requests')
        .insert(insertPayloads)
        .select(`
          *,
          store_items (item_code, item_name, cost, variants),
          store_users (full_name, email, temple, store_access_level)
        `);

      if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });

      logStoreActivity({
        userId: user.id,
        action: "CREATE_REQUEST_BATCH",
        details: `Created batch of ${items.length} items for ${is_guest ? guest_name : 'user'}`
      }).catch(() => {});

      return NextResponse.json(createdRows);
    }

    // Look up store item for snapshotting name and price
    const { data: storeItem } = await supabaseIdktAdmin!
      .from('store_items')
      .select('item_code, item_name, cost, variants')
      .eq('id', item_id)
      .maybeSingle();

    const rawVariant = selected_variant || "";
    let cleanVar = rawVariant;
    let approvedBy = undefined;
    let source = target_user_id ? "Added by Manager" : (is_guest ? "Guest Entry" : "Self Request");

    if (typeof rawVariant === "string" && rawVariant.startsWith('{') && rawVariant.endsWith('}')) {
      try {
        const parsed = JSON.parse(rawVariant);
        if (parsed && typeof parsed === "object") {
          cleanVar = parsed.variant !== undefined ? parsed.variant : (parsed.label !== undefined ? parsed.label : rawVariant);
          if (parsed.approved_by || parsed.approvedBy) approvedBy = parsed.approved_by || parsed.approvedBy;
          if (parsed.source) source = parsed.source;
        }
      } catch (e) {}
    }

    const unitCost = storeItem ? getVariantCost(cleanVar, storeItem.variants, Number(storeItem.cost) || 0) : 0;

    const isAutoApprove = Boolean(auto_approve) && isAdminUser;
    const initialStatus = isAutoApprove ? 'approved' : 'pending';

    const variantPayload = JSON.stringify({
      variant: cleanVar,
      snapshot_item_name: storeItem?.item_name || "Item",
      snapshot_item_code: storeItem?.item_code || "",
      snapshot_cost: unitCost,
      approved_by: approvedBy || (isAutoApprove ? (user.email || "Admin") : undefined),
      source: source
    });

    const insertPayload: any = {
      user_id: requestUserId,
      item_id,
      quantity: Number(quantity) || 1,
      selected_variant: variantPayload,
      status: initialStatus
    };

    if (request_date) {
      const parsedDate = new Date(request_date);
      if (!isNaN(parsedDate.getTime())) {
        const now = new Date();
        parsedDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
        insertPayload.created_at = parsedDate.toISOString();
      }
    }

    const { data, error } = await supabaseIdktAdmin!
      .from('store_requests')
      .insert(insertPayload)
      .select(`
        *,
        store_items (item_code, item_name, cost, variants),
        store_users (full_name, email, temple, store_access_level)
      `)
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    logStoreActivity({
      userId: user.id,
      userName: (user as any)?.user_metadata?.full_name || (user.email ? user.email.split('@')[0] : 'User'),
      userEmail: user.email || 'N/A',
      action: "CREATE_REQUEST",
      details: `Created request for ${(data as any)?.store_users?.full_name || 'user'}: ${quantity}x ${(data as any)?.store_items?.item_name || 'Item'}`,
      metadata: { requestId: data.id, itemId: item_id, quantity }
    });

    return NextResponse.json(data);
  } catch (err: any) {
    console.error("Error creating store request:", err);
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader) return NextResponse.json({ error: "No auth header" }, { status: 401 });
    
    const user = getUserFromToken(request);
    if (!user || !user.id) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    
    if (!(await checkIsAdmin(user.id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const { id, ids, status, quantity, selected_variant, item_id, approved_by } = body;

    if (ids && Array.isArray(ids) && ids.length > 0) {
      const updatePayload: any = { 
        status: status || 'approved',
        updated_at: new Date().toISOString() 
      };

      const { data, error } = await supabaseIdktAdmin!
        .from('store_requests')
        .update(updatePayload)
        .in('id', ids)
        .select(`
          *,
          store_items (item_code, item_name, cost, variants),
          store_users (full_name, email, temple, store_access_level)
        `);

      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      logStoreActivity({
        userId: user.id,
        action: status === 'approved' ? "BULK_APPROVE" : "BULK_UPDATE",
        details: `${status === 'approved' ? 'Approved' : 'Updated'} ${ids.length} requests in bulk.`
      }).catch(() => {});

      return NextResponse.json({ success: true, count: ids.length, data });
    }

    if (!id) return NextResponse.json({ error: "Missing request ID" }, { status: 400 });

    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (status) updatePayload.status = status;
    if (quantity !== undefined) updatePayload.quantity = Number(quantity);
    if (item_id) updatePayload.item_id = item_id;

    if (status === 'approved' || selected_variant !== undefined) {
      let payloadObj: any = {};
      let cleanVar = selected_variant || "";
      if (typeof selected_variant === "string" && selected_variant.startsWith('{') && selected_variant.endsWith('}')) {
        try {
          payloadObj = JSON.parse(selected_variant);
          cleanVar = payloadObj.variant !== undefined ? payloadObj.variant : selected_variant;
        } catch (e) {}
      } else if (typeof selected_variant === "object" && selected_variant !== null) {
        payloadObj = selected_variant;
        cleanVar = payloadObj.variant || "";
      }

      // Snapshot current store item name, item code, and variant cost at the exact moment of approval
      const targetReqId = id;
      const { data: existingReq } = await supabaseIdktAdmin!
        .from('store_requests')
        .select('item_id, selected_variant, store_items (item_code, item_name, cost, variants)')
        .eq('id', targetReqId)
        .maybeSingle();

      const sItem = (existingReq as any)?.store_items;
      if (sItem) {
        payloadObj.snapshot_item_name = sItem.item_name;
        payloadObj.snapshot_item_code = sItem.item_code;
        payloadObj.snapshot_cost = getVariantCost(cleanVar, sItem.variants, Number(sItem.cost) || 0);
      }

      payloadObj.variant = cleanVar;
      updatePayload.selected_variant = JSON.stringify(payloadObj);
    }

    const { data, error } = await supabaseIdktAdmin!
      .from('store_requests')
      .update(updatePayload)
      .eq('id', id)
      .select(`
        *,
        store_items (item_code, item_name, cost, variants),
        store_users (full_name, email, temple, store_access_level)
      `)
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    logStoreActivity({
      userId: user.id,
      userName: (data as any)?.store_users?.full_name || user.email || "Admin",
      userEmail: (data as any)?.store_users?.email || user.email || "N/A",
      action: status === 'approved' ? "APPROVE_REQUEST" : (status === 'rejected' ? "REJECT_REQUEST" : "UPDATE_REQUEST"),
      details: status === 'approved' 
        ? `Approved request for ${(data as any)?.store_users?.full_name || 'user'} (${(data as any)?.quantity || 1}x ${(data as any)?.store_items?.item_name || 'item'})`
        : (status === 'rejected'
            ? `Rejected pending request for ${(data as any)?.store_users?.full_name || 'user'} (${(data as any)?.quantity || 1}x ${(data as any)?.store_items?.item_name || 'item'})`
            : `Updated request status to ${status || 'updated'}`),
      metadata: { requestId: id, status, quantity }
    });

    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader) return NextResponse.json({ error: "No auth header" }, { status: 401 });
    const token = authHeader.replace("Bearer ", "");
    
    const user = getUserFromToken(request);
    if (!user || !user.id) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const idsParam = searchParams.get('ids');
    if (!id && !idsParam) return NextResponse.json({ error: "Missing ID" }, { status: 400 });

    const isAdmin = await checkIsAdmin(user.id);

    if (idsParam) {
      const ids = idsParam.split(',').map(s => s.trim()).filter(Boolean);
      let query = supabaseIdktAdmin!.from('store_requests').delete().in('id', ids);
      if (!isAdmin) {
        query = query.eq('user_id', user.id);
      }
      const { error } = await query;
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ success: true, count: ids.length });
    }

    // Fetch existing request to inspect status and details before deleting
    const { data: existingReq } = await supabaseIdktAdmin!
      .from('store_requests')
      .select(`
        id, status, quantity, user_id,
        store_items (item_name),
        store_users (full_name, email)
      `)
      .eq('id', id)
      .maybeSingle();

    // Ensure they own it or are admin
    
    let query = supabaseIdktAdmin!.from('store_requests').delete().eq('id', id);
    if (!isAdmin) {
      query = query.eq('user_id', user.id);
    }

    const { error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const reqUser = (existingReq as any)?.store_users?.full_name || 'user';
    const reqItem = (existingReq as any)?.store_items?.item_name || 'item';
    const reqQty = (existingReq as any)?.quantity || 1;
    const reqStatus = (existingReq as any)?.status || 'pending';

    const isPendingRejection = reqStatus === 'pending';
    const actionName = isPendingRejection ? "REJECT_REQUEST" : "DELETE_REQUEST_HISTORY";
    const detailsMsg = isPendingRejection
      ? `Rejected & removed request for ${reqUser} (${reqQty}x ${reqItem})`
      : `Deleted master audit history record for ${reqUser} (${reqQty}x ${reqItem})`;

    logStoreActivity({
      userId: user.id,
      userName: (user as any)?.user_metadata?.full_name || user.email || "Admin",
      userEmail: user.email || "N/A",
      action: actionName,
      details: detailsMsg,
      metadata: { requestId: id, status: reqStatus, item_name: reqItem, quantity: reqQty }
    });
    
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
