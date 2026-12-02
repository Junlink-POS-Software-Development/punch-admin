-- ==============================================================================
-- FILE MANAGER V2: STRICT STORE PARTITIONING, CUSTOMER PROFILE FOLDERS & FAST RPCs
-- ==============================================================================
-- 1. Fixes store partitioning in can_access_store_files (removes global role='admin' leak)
-- 2. Adds storage RLS helper for customer-documents bucket
-- 3. Adds composite index on public.customers(store_id, full_name)
-- 4. Creates get_store_file_manager_overview(p_store_id) -> 1-query folders + stats
-- 5. Creates list_store_files_paginated(...) -> paginated folder, customer & store-wide search
-- ==============================================================================

-- 1. Ensure both storage buckets exist and are public for read URLs (mutations protected by RLS)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'file-manager',
  'file-manager',
  true,
  52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'image/avif', 'application/octet-stream']
),
(
  'customer-documents',
  'customer-documents',
  true,
  52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml', 'image/avif', 'application/octet-stream']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Supporting index on public.customers for fast folder listing & search per store
CREATE INDEX IF NOT EXISTS idx_customers_store_full_name
  ON public.customers (store_id, full_name);

-- 3. Strict Store Partitioning Helper
-- Grants access ONLY to the store's owner, co-admins, or enrolled staff members.
CREATE OR REPLACE FUNCTION public.can_access_store_files(folder_store_text text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_store_id uuid;
BEGIN
  -- Service role always allowed
  IF auth.role() = 'service_role' THEN
    RETURN true;
  END IF;

  IF auth.uid() IS NULL OR folder_store_text IS NULL OR folder_store_text = '' THEN
    RETURN false;
  END IF;

  -- Personal UID fallback path
  IF folder_store_text = auth.uid()::text THEN
    RETURN true;
  END IF;

  -- Active store claim in JWT app_metadata
  IF (auth.jwt() -> 'app_metadata' ->> 'store_id') = folder_store_text THEN
    RETURN true;
  END IF;

  -- Must be valid UUID to check stores/users tables
  IF folder_store_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;

  target_store_id := folder_store_text::uuid;

  -- Store Owner or Co-Admin in public.stores
  IF EXISTS (
    SELECT 1 FROM public.stores s
    WHERE s.store_id = target_store_id
      AND (
        s.user_id = auth.uid()
        OR auth.uid() = ANY(s.co_admins)
      )
  ) THEN
    RETURN true;
  END IF;

  -- Enrolled Store Member in public.users
  IF EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.user_id = auth.uid()
      AND u.store_id = target_store_id
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_access_store_files(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_store_files(text) TO service_role;

-- 4. Helper for customer-documents object paths:
-- Supports both legacy paths (customers/{uid_or_customer_id}/{file})
-- and store-partitioned paths (customers/{store_id}/{customer_id}/{file}).
CREATE OR REPLACE FUNCTION public.can_access_customer_document_object(object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seg1 text;
  seg2 text;
  seg2_uuid uuid;
  cust_store_id uuid;
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN true;
  END IF;

  IF auth.uid() IS NULL OR object_name IS NULL THEN
    RETURN false;
  END IF;

  seg1 := split_part(object_name, '/', 1);
  seg2 := split_part(object_name, '/', 2);

  IF seg1 <> 'customers' OR seg2 = '' THEN
    RETURN false;
  END IF;

  -- Direct user folder match
  IF seg2 = auth.uid()::text THEN
    RETURN true;
  END IF;

  -- Store UUID match
  IF public.can_access_store_files(seg2) THEN
    RETURN true;
  END IF;

  -- Customer UUID match -> check customer's store_id
  IF seg2 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    seg2_uuid := seg2::uuid;
    SELECT c.store_id INTO cust_store_id
    FROM public.customers c
    WHERE c.id = seg2_uuid;

    IF cust_store_id IS NOT NULL AND public.can_access_store_files(cust_store_id::text) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_access_customer_document_object(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_customer_document_object(text) TO service_role;

-- Storage RLS Policies for customer-documents bucket
DROP POLICY IF EXISTS "Allow store members and admins to read customer docs" ON storage.objects;
CREATE POLICY "Allow store members and admins to read customer docs"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'customer-documents'
  AND public.can_access_customer_document_object(name)
);

DROP POLICY IF EXISTS "Allow store members and admins to upload customer docs" ON storage.objects;
CREATE POLICY "Allow store members and admins to upload customer docs"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'customer-documents'
  AND public.can_access_customer_document_object(name)
);

DROP POLICY IF EXISTS "Allow store members and admins to update customer docs" ON storage.objects;
CREATE POLICY "Allow store members and admins to update customer docs"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'customer-documents'
  AND public.can_access_customer_document_object(name)
)
WITH CHECK (
  bucket_id = 'customer-documents'
  AND public.can_access_customer_document_object(name)
);

DROP POLICY IF EXISTS "Allow store members and admins to delete customer docs" ON storage.objects;
CREATE POLICY "Allow store members and admins to delete customer docs"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'customer-documents'
  AND public.can_access_customer_document_object(name)
);

-- ==============================================================================
-- 5. RPC: get_store_file_manager_overview(p_store_id uuid)
-- Replaces N+1 storage.list() loops and getStorageStats() with 1 fast query.
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.get_store_file_manager_overview(p_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_prefix text;
  v_store_folders jsonb;
  v_customer_folders jsonb;
  v_store_files bigint := 0;
  v_store_bytes bigint := 0;
  v_customer_files bigint := 0;
  v_customer_bytes bigint := 0;
  v_store_folder_count integer := 0;
  v_customer_folder_count integer := 0;
  v_customer_with_docs_count integer := 0;
BEGIN
  IF p_store_id IS NULL OR NOT public.can_access_store_files(p_store_id::text) THEN
    RAISE EXCEPTION 'Unauthorized: You do not have access to this store''s files.';
  END IF;

  v_prefix := p_store_id::text || '/';

  -- A. Aggregate all folders & file stats in 'file-manager' bucket for this store
  WITH raw_objects AS (
    SELECT
      split_part(o.name, '/', 2) AS folder_name,
      split_part(o.name, '/', 3) AS file_name,
      COALESCE(NULLIF(o.metadata->>'size', '')::bigint, 0) AS byte_size,
      o.created_at,
      o.updated_at
    FROM storage.objects o
    WHERE o.bucket_id = 'file-manager'
      AND o.name LIKE (v_prefix || '%')
  ),
  grouped_folders AS (
    SELECT
      folder_name,
      COUNT(*) FILTER (WHERE file_name <> '' AND file_name <> '.keep')::integer AS file_count,
      COALESCE(SUM(CASE WHEN file_name <> '' AND file_name <> '.keep' THEN byte_size ELSE 0 END), 0)::bigint AS folder_bytes,
      MIN(created_at) AS created_at,
      MAX(updated_at) AS updated_at
    FROM raw_objects
    WHERE folder_name <> ''
      AND folder_name <> '.keep'
      AND position('.' IN folder_name) = 0
    GROUP BY folder_name
  ),
  with_public AS (
    SELECT folder_name, file_count, folder_bytes, created_at, updated_at FROM grouped_folders
    UNION ALL
    SELECT 'public', 0, 0::bigint, now(), now()
    WHERE NOT EXISTS (SELECT 1 FROM grouped_folders WHERE folder_name = 'public')
  )
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', wp.folder_name,
          'name', wp.folder_name,
          'fileCount', wp.file_count,
          'totalBytes', wp.folder_bytes,
          'isPublic', (wp.folder_name = 'public'),
          'createdAt', wp.created_at,
          'updatedAt', wp.updated_at
        )
        ORDER BY (CASE WHEN wp.folder_name = 'public' THEN 0 ELSE 1 END), wp.folder_name ASC
      ),
      '[]'::jsonb
    ),
    COALESCE(SUM(wp.file_count), 0)::bigint,
    COALESCE(SUM(wp.folder_bytes), 0)::bigint,
    COUNT(*)::integer
  INTO v_store_folders, v_store_files, v_store_bytes, v_store_folder_count
  FROM with_public wp;

  -- B. Aggregate Customer Registration Profile folders & document stats for this store
  WITH store_customers AS (
    SELECT
      c.id,
      c.full_name,
      c.phone_number,
      COALESCE(cardinality(c.documents), 0)::integer AS file_count,
      COALESCE((c.document_metadata->>'isLocked')::boolean, false) AS is_locked,
      c.documents,
      c.created_at
    FROM public.customers c
    WHERE c.store_id = p_store_id
  ),
  customer_doc_paths AS (
    SELECT
      CASE
        WHEN position('/customer-documents/' IN split_part(doc_url, '?', 1)) > 0
          THEN split_part(split_part(doc_url, '?', 1), '/customer-documents/', 2)
        ELSE NULL
      END AS obj_path
    FROM store_customers sc,
    LATERAL unnest(COALESCE(sc.documents, '{}'::text[])) AS doc_url
  ),
  customer_bytes_calc AS (
    SELECT COALESCE(SUM(COALESCE(NULLIF(o.metadata->>'size', '')::bigint, 0)), 0)::bigint AS bytes_sum
    FROM customer_doc_paths cdp
    JOIN storage.objects o
      ON o.bucket_id = 'customer-documents'
     AND o.name = cdp.obj_path
    WHERE cdp.obj_path IS NOT NULL
  )
  SELECT
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', 'customer:' || sc.id::text,
            'name', 'customer:' || sc.id::text,
            'customerId', sc.id,
            'displayName', sc.full_name,
            'subtitle', sc.phone_number,
            'fileCount', sc.file_count,
            'isLocked', sc.is_locked,
            'createdAt', sc.created_at
          )
          ORDER BY LOWER(sc.full_name) ASC, sc.created_at DESC
        )
        FROM store_customers sc
      ),
      '[]'::jsonb
    ),
    COALESCE((SELECT SUM(sc.file_count) FROM store_customers sc), 0)::bigint,
    COALESCE((SELECT bytes_sum FROM customer_bytes_calc), 0)::bigint,
    COALESCE((SELECT COUNT(*) FROM store_customers), 0)::integer,
    COALESCE((SELECT COUNT(*) FROM store_customers WHERE file_count > 0), 0)::integer
  INTO
    v_customer_folders,
    v_customer_files,
    v_customer_bytes,
    v_customer_folder_count,
    v_customer_with_docs_count;

  RETURN jsonb_build_object(
    'storeFolders', v_store_folders,
    'customerFolders', v_customer_folders,
    'stats', jsonb_build_object(
      'storeFiles', v_store_files,
      'storeBytes', v_store_bytes,
      'customerFiles', v_customer_files,
      'customerBytes', v_customer_bytes,
      'totalFiles', v_store_files + v_customer_files,
      'totalBytes', v_store_bytes + v_customer_bytes,
      'totalFolders', v_store_folder_count + v_customer_with_docs_count,
      'storeFolderCount', v_store_folder_count,
      'customerFolderCount', v_customer_folder_count,
      'customerWithDocsCount', v_customer_with_docs_count
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_store_file_manager_overview(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_file_manager_overview(uuid) TO service_role;

-- ==============================================================================
-- 6. RPC: list_store_files_paginated(...)
-- Supports paginated browsing for store folders, customer folders, and global search.
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.list_store_files_paginated(
  p_store_id uuid,
  p_folder_kind text DEFAULT 'storage',
  p_folder_name text DEFAULT 'public',
  p_customer_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 60,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_search text := NULLIF(LOWER(TRIM(COALESCE(p_search, ''))), '');
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 60), 250));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_files jsonb := '[]'::jsonb;
  v_total bigint := 0;
BEGIN
  IF p_store_id IS NULL OR NOT public.can_access_store_files(p_store_id::text) THEN
    RAISE EXCEPTION 'Unauthorized: You do not have access to this store''s files.';
  END IF;

  IF p_folder_kind = 'storage' THEN
    -- Paginated files inside a specific store folder ('public' or custom folder)
    WITH matched AS (
      SELECT
        COALESCE(o.id::text, p_folder_name || '_' || split_part(o.name, '/', 3)) AS id,
        split_part(o.name, '/', 3) AS file_name,
        p_folder_name AS folder,
        p_folder_name AS folder_label,
        'storage'::text AS source,
        NULL::uuid AS customer_id,
        'file-manager'::text AS bucket,
        o.name AS storage_path,
        NULL::text AS direct_url,
        COALESCE(NULLIF(o.metadata->>'size', '')::bigint, 0) AS size,
        COALESCE(NULLIF(o.metadata->>'mimetype', ''), 'image/webp') AS mimetype,
        COALESCE(o.created_at, now()) AS created_at,
        COALESCE(o.updated_at, now()) AS updated_at
      FROM storage.objects o
      WHERE o.bucket_id = 'file-manager'
        AND o.name LIKE (p_store_id::text || '/' || p_folder_name || '/%')
        AND split_part(o.name, '/', 3) <> ''
        AND split_part(o.name, '/', 3) <> '.keep'
        AND split_part(o.name, '/', 4) = ''
        AND (
          v_search IS NULL
          OR LOWER(split_part(o.name, '/', 3)) LIKE ('%' || v_search || '%')
        )
    ),
    counted AS (
      SELECT m.*, COUNT(*) OVER() AS total_count
      FROM matched m
      ORDER BY m.created_at DESC, m.file_name ASC
      LIMIT v_limit OFFSET v_offset
    )
    SELECT
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'name', c.file_name,
            'displayName', NULL,
            'folder', c.folder,
            'folderLabel', c.folder_label,
            'source', c.source,
            'customerId', c.customer_id,
            'bucket', c.bucket,
            'storagePath', c.storage_path,
            'directUrl', c.direct_url,
            'size', c.size,
            'mimetype', c.mimetype,
            'createdAt', c.created_at,
            'updatedAt', c.updated_at
          )
        ),
        '[]'::jsonb
      ),
      COALESCE(MAX(c.total_count), 0)
    INTO v_files, v_total
    FROM counted c;

  ELSIF p_folder_kind = 'customer' THEN
    -- Paginated files inside a Customer Registration Profile folder
    WITH cust_docs AS (
      SELECT
        c.id AS customer_id,
        c.full_name,
        COALESCE((c.document_metadata->>'isLocked')::boolean, false) AS is_locked,
        d.doc_url,
        d.ord,
        c.document_metadata->'fileNames'->>d.doc_url AS custom_label,
        c.created_at AS customer_created_at,
        CASE
          WHEN position('/customer-documents/' IN split_part(d.doc_url, '?', 1)) > 0
            THEN split_part(split_part(d.doc_url, '?', 1), '/customer-documents/', 2)
          ELSE NULL
        END AS obj_path,
        regexp_replace(split_part(d.doc_url, '?', 1), '^.*/', '') AS raw_file_name
      FROM public.customers c
      CROSS JOIN LATERAL unnest(COALESCE(c.documents, '{}'::text[])) WITH ORDINALITY AS d(doc_url, ord)
      WHERE c.store_id = p_store_id
        AND c.id = p_customer_id
    ),
    enriched AS (
      SELECT
        'custdoc:' || cd.customer_id::text || ':' || cd.ord::text || ':' || cd.raw_file_name AS id,
        cd.raw_file_name AS file_name,
        cd.custom_label AS display_name,
        'customer:' || cd.customer_id::text AS folder,
        cd.full_name AS folder_label,
        'customer'::text AS source,
        cd.customer_id,
        cd.is_locked,
        'customer-documents'::text AS bucket,
        COALESCE(cd.obj_path, '') AS storage_path,
        cd.doc_url AS direct_url,
        COALESCE(NULLIF(o.metadata->>'size', '')::bigint, 0) AS size,
        COALESCE(NULLIF(o.metadata->>'mimetype', ''), 'image/webp') AS mimetype,
        COALESCE(o.created_at, cd.customer_created_at, now()) AS created_at,
        COALESCE(o.updated_at, cd.customer_created_at, now()) AS updated_at,
        cd.ord
      FROM cust_docs cd
      LEFT JOIN storage.objects o
        ON o.bucket_id = 'customer-documents'
       AND o.name = cd.obj_path
      WHERE (
        v_search IS NULL
        OR LOWER(COALESCE(cd.custom_label, cd.raw_file_name)) LIKE ('%' || v_search || '%')
        OR LOWER(cd.raw_file_name) LIKE ('%' || v_search || '%')
      )
    ),
    counted AS (
      SELECT e.*, COUNT(*) OVER() AS total_count
      FROM enriched e
      ORDER BY e.ord ASC
      LIMIT v_limit OFFSET v_offset
    )
    SELECT
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'name', c.file_name,
            'displayName', c.display_name,
            'folder', c.folder,
            'folderLabel', c.folder_label,
            'source', c.source,
            'customerId', c.customer_id,
            'isLocked', c.is_locked,
            'bucket', c.bucket,
            'storagePath', c.storage_path,
            'directUrl', c.direct_url,
            'size', c.size,
            'mimetype', c.mimetype,
            'createdAt', c.created_at,
            'updatedAt', c.updated_at
          )
        ),
        '[]'::jsonb
      ),
      COALESCE(MAX(c.total_count), 0)
    INTO v_files, v_total
    FROM counted c;

  ELSE
    -- 'all': Store-wide search across ALL store folders AND customer profile folders
    WITH store_matches AS (
      SELECT
        COALESCE(o.id::text, split_part(o.name, '/', 2) || '_' || split_part(o.name, '/', 3)) AS id,
        split_part(o.name, '/', 3) AS file_name,
        NULL::text AS display_name,
        split_part(o.name, '/', 2) AS folder,
        split_part(o.name, '/', 2) AS folder_label,
        'storage'::text AS source,
        NULL::uuid AS customer_id,
        false AS is_locked,
        'file-manager'::text AS bucket,
        o.name AS storage_path,
        NULL::text AS direct_url,
        COALESCE(NULLIF(o.metadata->>'size', '')::bigint, 0) AS size,
        COALESCE(NULLIF(o.metadata->>'mimetype', ''), 'image/webp') AS mimetype,
        COALESCE(o.created_at, now()) AS created_at,
        COALESCE(o.updated_at, now()) AS updated_at
      FROM storage.objects o
      WHERE o.bucket_id = 'file-manager'
        AND o.name LIKE (p_store_id::text || '/%')
        AND split_part(o.name, '/', 2) <> ''
        AND split_part(o.name, '/', 3) <> ''
        AND split_part(o.name, '/', 3) <> '.keep'
        AND split_part(o.name, '/', 4) = ''
        AND (
          v_search IS NULL
          OR LOWER(split_part(o.name, '/', 3)) LIKE ('%' || v_search || '%')
          OR LOWER(split_part(o.name, '/', 2)) LIKE ('%' || v_search || '%')
        )
    ),
    customer_matches AS (
      SELECT
        'custdoc:' || c.id::text || ':' || d.ord::text || ':' || regexp_replace(split_part(d.doc_url, '?', 1), '^.*/', '') AS id,
        regexp_replace(split_part(d.doc_url, '?', 1), '^.*/', '') AS file_name,
        (c.document_metadata->'fileNames'->>d.doc_url) AS display_name,
        'customer:' || c.id::text AS folder,
        c.full_name AS folder_label,
        'customer'::text AS source,
        c.id AS customer_id,
        COALESCE((c.document_metadata->>'isLocked')::boolean, false) AS is_locked,
        'customer-documents'::text AS bucket,
        COALESCE(
          CASE
            WHEN position('/customer-documents/' IN split_part(d.doc_url, '?', 1)) > 0
              THEN split_part(split_part(d.doc_url, '?', 1), '/customer-documents/', 2)
            ELSE NULL
          END,
          ''
        ) AS storage_path,
        d.doc_url AS direct_url,
        COALESCE(NULLIF(o.metadata->>'size', '')::bigint, 0) AS size,
        COALESCE(NULLIF(o.metadata->>'mimetype', ''), 'image/webp') AS mimetype,
        COALESCE(o.created_at, c.created_at, now()) AS created_at,
        COALESCE(o.updated_at, c.created_at, now()) AS updated_at
      FROM public.customers c
      CROSS JOIN LATERAL unnest(COALESCE(c.documents, '{}'::text[])) WITH ORDINALITY AS d(doc_url, ord)
      LEFT JOIN storage.objects o
        ON o.bucket_id = 'customer-documents'
       AND o.name = (
         CASE
           WHEN position('/customer-documents/' IN split_part(d.doc_url, '?', 1)) > 0
             THEN split_part(split_part(d.doc_url, '?', 1), '/customer-documents/', 2)
           ELSE NULL
         END
       )
      WHERE c.store_id = p_store_id
        AND (
          v_search IS NULL
          OR LOWER(c.full_name) LIKE ('%' || v_search || '%')
          OR LOWER(COALESCE(c.document_metadata->'fileNames'->>d.doc_url, '')) LIKE ('%' || v_search || '%')
          OR LOWER(regexp_replace(split_part(d.doc_url, '?', 1), '^.*/', '')) LIKE ('%' || v_search || '%')
        )
    ),
    combined AS (
      SELECT * FROM store_matches
      UNION ALL
      SELECT * FROM customer_matches
    ),
    counted AS (
      SELECT cb.*, COUNT(*) OVER() AS total_count
      FROM combined cb
      ORDER BY cb.created_at DESC, cb.file_name ASC
      LIMIT v_limit OFFSET v_offset
    )
    SELECT
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'name', c.file_name,
            'displayName', c.display_name,
            'folder', c.folder,
            'folderLabel', c.folder_label,
            'source', c.source,
            'customerId', c.customer_id,
            'isLocked', c.is_locked,
            'bucket', c.bucket,
            'storagePath', c.storage_path,
            'directUrl', c.direct_url,
            'size', c.size,
            'mimetype', c.mimetype,
            'createdAt', c.created_at,
            'updatedAt', c.updated_at
          )
        ),
        '[]'::jsonb
      ),
      COALESCE(MAX(c.total_count), 0)
    INTO v_files, v_total
    FROM counted c;
  END IF;

  RETURN jsonb_build_object(
    'files', v_files,
    'totalCount', v_total,
    'hasMore', ((v_offset + jsonb_array_length(v_files)) < v_total)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_store_files_paginated(uuid, text, text, uuid, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_store_files_paginated(uuid, text, text, uuid, text, integer, integer) TO service_role;
