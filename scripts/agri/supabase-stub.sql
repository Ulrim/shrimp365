-- 수요 예측 RLS 검증용 Supabase 흉내 — auth 스키마, 역할, auth.uid(), farms·tanks·farm_viewers·alerts
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
CREATE TABLE public.farms (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users(id), name text, latitude double precision, longitude double precision);
CREATE TABLE public.tanks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), farm_id uuid REFERENCES public.farms(id), name text, stocking_date date, harvest_date date);
CREATE TABLE public.farm_viewers (farm_id uuid REFERENCES public.farms(id), user_id uuid REFERENCES auth.users(id), PRIMARY KEY (farm_id, user_id));
ALTER TABLE public.farms ENABLE ROW LEVEL SECURITY;
CREATE POLICY farms_own ON public.farms FOR ALL USING (user_id = auth.uid());
ALTER TABLE public.tanks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tanks_own ON public.tanks FOR ALL USING (farm_id IN (SELECT id FROM public.farms WHERE user_id = auth.uid()));
GRANT USAGE ON SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
GRANT ALL ON public.farms, public.tanks, public.farm_viewers TO authenticated;
CREATE TABLE public.alerts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tank_id uuid REFERENCES public.tanks(id), type text, message text, resolved boolean DEFAULT false, created_at timestamptz DEFAULT now());
