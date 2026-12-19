-- Audit d'architecture, lot 4 « données » (v0.624, ADR-355). Migration auto-adaptative : chaque contrôle et chaque clé
-- n'est posé que si TOUTES les lignes existantes le respectent (sinon NOTICE, rien n'est cassé ni effacé).
-- deux-temps: élargissement de waiter_closings (numeric 12,2 -> 19,2, même échelle) sans réécriture ni perte ; l'ancienne image lit et écrit les mêmes valeurs.
ALTER TABLE "waiter_closings" ALTER COLUMN "groupe" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "waiter_closings" ALTER COLUMN "cb" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "waiter_closings" ALTER COLUMN "especes" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
ALTER TABLE "waiter_closings" ALTER COLUMN "autre" SET DATA TYPE numeric(19, 2);
--> statement-breakpoint
-- ARC-16 : contrôles des colonnes d'état restées libres (valeurs écrites par le code, vérifiées une à une).
CREATE OR REPLACE FUNCTION altair_try_check(tbl text, cname text, expr text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE bad boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = cname AND conrelid = format('public.%I', tbl)::regclass) THEN RETURN; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE (%s) IS FALSE)', tbl, expr) INTO bad;
  IF bad THEN RAISE NOTICE 'Contrôle % non posé : des lignes de % ne le respectent pas', cname, tbl;
  ELSE EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', tbl, cname, expr);
  END IF;
END $f$
--> statement-breakpoint
SELECT altair_try_check('feedback_comments', 'feedback_comments_from_status_ck', $e$"from_status" IS NULL OR "from_status" IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')$e$)
--> statement-breakpoint
SELECT altair_try_check('feedback_comments', 'feedback_comments_to_status_ck', $e$"to_status" IS NULL OR "to_status" IN ('recue', 'etude', 'prevue', 'en_cours', 'livree', 'pas_maintenant')$e$)
--> statement-breakpoint
SELECT altair_try_check('pennylane_records', 'pennylane_records_payment_status_ck', $e$"payment_status" IN ('paid', 'unpaid', 'partial', 'unknown')$e$)
--> statement-breakpoint
DROP FUNCTION altair_try_check(text, text, text)
--> statement-breakpoint
-- ARC-02 : une ligne ne peut plus pointer vers le parent d'un AUTRE restaurant. À côté de chaque clé simple (gardée), une
-- clé composite (organization_id, colonne) -> parent (organization_id, id), sur un index unique (organization_id, id) du parent.
-- Posée seulement si aucune ligne ne mélange deux restaurants ; validée ensuite (si la validation échoue, la clé reste
-- NOT VALID : elle protège quand même toutes les nouvelles lignes). Suppression : CASCADE si la clé simple est en
-- cascade, sinon NO ACTION (la clé simple, plus ancienne, agit d'abord : RESTRICT refuse, SET NULL vide la colonne).
-- Clés déclarées seulement en base, comme les index de la migration 0238 (liste : src/lib/db/org-keys.ts).
CREATE OR REPLACE FUNCTION altair_try_org_fk(child text, col text, parent text, cname text, del text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE bad boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = cname AND conrelid = format('public.%I', child)::regclass) THEN RETURN; END IF;
  EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I (organization_id, id)', parent || '_org_id_uq', parent);
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I c JOIN %I p ON p.id = c.%I WHERE c.organization_id <> p.organization_id)', child, parent, col) INTO bad;
  IF bad THEN
    RAISE NOTICE 'Clé % non posée : des lignes de % pointent vers un % d''un autre restaurant', cname, child, parent;
    RETURN;
  END IF;
  EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id, %I) REFERENCES %I (organization_id, id) ON DELETE %s NOT VALID', child, cname, col, parent, del);
  BEGIN
    EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', child, cname);
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE NOTICE 'Clé % laissée NOT VALID (ligne ajoutée pendant la migration)', cname;
  END;
END $f$
--> statement-breakpoint
SELECT altair_try_org_fk('employer_signatures', 'company_id', 'companies', 'employer_signatures_company_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('establishments', 'company_id', 'companies', 'establishments_company_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('absence_requests', 'employee_id', 'employees', 'absence_requests_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('candidates', 'employee_id', 'employees', 'candidates_employee_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('clock_events', 'employee_id', 'employees', 'clock_events_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('clock_pins', 'employee_id', 'employees', 'clock_pins_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_availabilities', 'employee_id', 'employees', 'employee_availabilities_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_contracts', 'employee_id', 'employees', 'employee_contracts_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_files', 'employee_id', 'employees', 'employee_files_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_health_coverages', 'employee_id', 'employees', 'employee_health_coverages_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_reviews', 'employee_id', 'employees', 'employee_reviews_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_signatures', 'employee_id', 'employees', 'employee_signatures_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_skills', 'employee_id', 'employees', 'employee_skills_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_trainings', 'employee_id', 'employees', 'employee_trainings_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employee_transport_allowances', 'employee_id', 'employees', 'employee_transport_allowances_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('employees', 'manager_id', 'employees', 'employees_manager_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('hour_bank_adjustments', 'employee_id', 'employees', 'hour_bank_adjustments_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('hygiene_rule_signatures', 'employee_id', 'employees', 'hygiene_rule_signatures_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('leave_adjustments', 'employee_id', 'employees', 'leave_adjustments_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('onboarding_items', 'employee_id', 'employees', 'onboarding_items_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('payroll_bonuses', 'employee_id', 'employees', 'payroll_bonuses_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('payroll_deductions', 'employee_id', 'employees', 'payroll_deductions_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('planning_absences', 'employee_id', 'employees', 'planning_absences_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('planning_notices', 'employee_id', 'employees', 'planning_notices_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('planning_rest_prefills', 'employee_id', 'employees', 'planning_rest_prefills_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('planning_signature_requests', 'employee_id', 'employees', 'planning_signature_requests_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('planning_signatures', 'employee_id', 'employees', 'planning_signatures_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('privacy_requests', 'employee_id', 'employees', 'privacy_requests_employee_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('register_entries', 'employee_id', 'employees', 'register_entries_employee_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('sales_server_links', 'employee_id', 'employees', 'sales_server_links_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('shifts', 'employee_id', 'employees', 'shifts_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('signature_requests', 'employee_id', 'employees', 'signature_requests_employee_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('staff_meals', 'employee_id', 'employees', 'staff_meals_employee_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('tablet_devices', 'operator_employee_id', 'employees', 'tablet_devices_operator_employee_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('cooling_methods', 'equipment_id', 'equipment', 'cooling_methods_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('maintenance_interventions', 'equipment_id', 'equipment', 'maintenance_interventions_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('maintenance_invoices', 'equipment_id', 'equipment', 'maintenance_invoices_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('maintenance_issues', 'equipment_id', 'equipment', 'maintenance_issues_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('oil_checks', 'equipment_id', 'equipment', 'oil_checks_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('temperature_readings', 'equipment_id', 'equipment', 'temperature_readings_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('temperature_sensors', 'equipment_id', 'equipment', 'temperature_sensors_equipment_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('bank_transactions', 'purchase_invoice_id', 'purchase_invoices', 'bank_transactions_purchase_invoice_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('credit_requests', 'invoice_id', 'purchase_invoices', 'credit_requests_invoice_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('fixed_assets', 'purchase_invoice_id', 'purchase_invoices', 'fixed_assets_purchase_invoice_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('pennylane_match_decisions', 'purchase_invoice_id', 'purchase_invoices', 'pennylane_match_decisions_purchase_invoice_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_invoice_lines', 'invoice_id', 'purchase_invoices', 'purchase_invoice_lines_invoice_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('catalog_price_changes', 'item_id', 'purchase_items', 'catalog_price_changes_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('credit_request_lines', 'item_id', 'purchase_items', 'credit_request_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('inventory_lines', 'item_id', 'purchase_items', 'inventory_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('invoice_label_links', 'item_id', 'purchase_items', 'invoice_label_links_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('item_stock_settings', 'item_id', 'purchase_items', 'item_stock_settings_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('kitchen_labels', 'item_id', 'purchase_items', 'kitchen_labels_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('media_assets', 'item_id', 'purchase_items', 'media_assets_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('order_template_lines', 'item_id', 'purchase_items', 'order_template_lines_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('pennylane_item_prices', 'item_id', 'purchase_items', 'pennylane_item_prices_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('price_request_lines', 'item_id', 'purchase_items', 'price_request_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_invoice_lines', 'item_id', 'purchase_items', 'purchase_invoice_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_order_lines', 'item_id', 'purchase_items', 'purchase_order_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('reception_control_lines', 'item_id', 'purchase_items', 'reception_control_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('recipe_lines', 'item_id', 'purchase_items', 'recipe_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('stock_expiry_lots', 'item_id', 'purchase_items', 'stock_expiry_lots_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('stock_losses', 'item_id', 'purchase_items', 'stock_losses_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('stock_transfer_lines', 'item_id', 'purchase_items', 'stock_transfer_lines_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('supplier_offers', 'item_id', 'purchase_items', 'supplier_offers_item_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('trace_labels', 'item_id', 'purchase_items', 'trace_labels_item_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('credit_requests', 'purchase_order_id', 'purchase_orders', 'credit_requests_purchase_order_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('delivery_note_scans', 'order_id', 'purchase_orders', 'delivery_note_scans_order_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_invoices', 'purchase_order_id', 'purchase_orders', 'purchase_invoices_purchase_order_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_order_lines', 'order_id', 'purchase_orders', 'purchase_order_lines_order_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_orders', 'backorder_of_id', 'purchase_orders', 'purchase_orders_backorder_of_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('reception_controls', 'purchase_order_id', 'purchase_orders', 'reception_controls_purchase_order_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('dish_quality_checks', 'recipe_id', 'recipes', 'dish_quality_checks_recipe_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('kitchen_labels', 'recipe_id', 'recipes', 'kitchen_labels_recipe_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('media_assets', 'recipe_id', 'recipes', 'media_assets_recipe_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('recipe_lines', 'recipe_id', 'recipes', 'recipe_lines_recipe_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('recipe_lines', 'sub_recipe_id', 'recipes', 'recipe_lines_sub_recipe_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('recipe_versions', 'recipe_id', 'recipes', 'recipe_versions_recipe_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('sales_product_recipe_history', 'recipe_id', 'recipes', 'sales_product_recipe_history_recipe_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('sales_product_recipes', 'recipe_id', 'recipes', 'sales_product_recipes_recipe_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('staff_meals', 'recipe_id', 'recipes', 'staff_meals_recipe_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('catalog_price_changes', 'supplier_id', 'suppliers', 'catalog_price_changes_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('credit_requests', 'supplier_id', 'suppliers', 'credit_requests_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('fixed_assets', 'supplier_id', 'suppliers', 'fixed_assets_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('mail_documents', 'supplier_id', 'suppliers', 'mail_documents_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('order_templates', 'supplier_id', 'suppliers', 'order_templates_supplier_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('price_request_suppliers', 'supplier_id', 'suppliers', 'price_request_suppliers_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_invoices', 'supplier_id', 'suppliers', 'purchase_invoices_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_items', 'default_supplier_id', 'suppliers', 'purchase_items_default_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_order_groups', 'supplier_id', 'suppliers', 'purchase_order_groups_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('purchase_orders', 'supplier_id', 'suppliers', 'purchase_orders_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('reception_controls', 'supplier_id', 'suppliers', 'reception_controls_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('register_entries', 'supplier_id', 'suppliers', 'register_entries_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('supplier_customer_refs', 'supplier_id', 'suppliers', 'supplier_customer_refs_supplier_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('supplier_logos', 'supplier_id', 'suppliers', 'supplier_logos_supplier_id_org_fk', 'CASCADE');
--> statement-breakpoint
SELECT altair_try_org_fk('supplier_offers', 'supplier_id', 'suppliers', 'supplier_offers_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
SELECT altair_try_org_fk('supplier_payment_notices', 'supplier_id', 'suppliers', 'supplier_payment_notices_supplier_id_org_fk', 'NO ACTION');
--> statement-breakpoint
DROP FUNCTION altair_try_org_fk(text, text, text, text, text)
