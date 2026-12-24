import { NextResponse } from 'next/server';
import { supabaseIdktAdmin } from '@/lib/supabaseIdkt';
import { supabaseAdmin } from '@/lib/supabase';
import { getUserFromToken } from '@/lib/auth-utils';
import { getVariantCost } from '@/lib/store-variant-utils';
import { logStoreActivity } from '@/lib/store-logger';

const adminCheckCache = new Map<string, { isAdmin: boolean; timestamp: number }>();

async function checkIsAdmin(userId: string) {
  const cached = adminCheckCache.get(userId);
  if (cached && (Date.now() - cached.timestamp < 60000)) {
    return cached.isAdmin;
  }

  const { data: storeUser } = await supabaseIdktAdmin!
    .from('store_users')
    .select('is_store_admin')
    .eq('id', userId)
    .maybeSingle();

  if (storeUser?.is_store_admin) {
    adminCheckCache.set(userId, { isAdmin: true, timestamp: Date.now() });
    return true;
  }

  const { data: profile } = await supabaseAdmin!
    .from('profiles')
    .select('role, roles')
    .eq('id', userId)
    .maybeSingle();

  const rawRoles = Array.isArray(profile?.roles) 
    ? profile.roles 
    : [profile?.role].filter((r: any) => r != null);

  const uRoles = rawRoles.map((r: any) => Number(r)).filter((r: any) => !isNaN(r));
  const isAdmin = uRoles.includes(1) || uRoles.includes(8) || uRoles.includes(9);
  adminCheckCache.set(userId, { isAdmin, timestamp: Date.now() });
  return isAdmin;
}

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader) return NextResponse.json({ error: "No auth header" }, { status: 401 });
    const token = authHeader.replace("Bearer ", "");
    
    const user = getUserFromToken(request);
    if (!user || !user.id) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    
    if (!supabaseIdktAdmin) return NextResponse.json({ error: "IDKT DB not configured" }, { status: 500 });

    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('mode'); // 'all', 'pending', 'approved', 'mine'

    let query = supabaseIdktAdmin!
      .from('store_requests')
      .select(`
        id, user_id, item_id, quantity, selected_variant, status, created_at,
        store_items (item_code, item_name, cost, variants),
        store_users (full_name, email, temple, store_access_level)
      `)
      .order('created_at', { ascending: false });

    if (mode === 'mine') {
      query = query.eq('user_id', user.id);
    } else {
      // Must be admin to query all/pending/approved
      if (!(await checkIsAdmin(user.id))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (mode === 'pending') {
        query = query.eq('status', 'pending');
      } else if (mode === 'approved') {
        query = query.eq('status', 'approved');
      }
    }

    const { data, error } = await query;

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // For pending mode, attach lastIssuedDate directly on the server so client doesn't need to wait for all 1,200+ approved rows
    if (mode === 'pending' && Array.isArray(data) && data.length > 0) {
      const userIds = Array.from(new Set(data.map((r: any) => r.user_id).filter(Boolean)));
      if (userIds.length > 0) {
        const { data: recentApproved } = await supabaseIdktAdmin!
          .from('store_requests')
          .select('user_id, item_id, created_at')
          .eq('status', 'approved')
          .in('user_id', userIds)
          .order('created_at', { ascending: false });

        if (Array.isArray(recentApproved)) {
          const lastMap = new Map<string, string>();
          for (const a of recentApproved) {
            const k = `${a.user_id}::${a.item_id}`;
            if (!lastMap.has(k)) lastMap.set(k, a.created_at);
          }
          for (const r of data as any[]) {
            r.lastIssuedDate = lastMap.get(`${r.user_id}::${r.item_id}`) || null;
          }
        }
      }
    }

    return NextResponse.json(data);
  } catch (err) {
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
