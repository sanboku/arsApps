import { createContext, useContext, useEffect } from 'react'

/** 画面の中の場所（タブ名など）をパンくずリストの最後に出すための仕組み */
export const CrumbContext = createContext<(sub: string | null) => void>(() => {})

/** パンくずリストの最後の項目（例：請求・支払 › 受注案件一覧）を設定する */
export function useCrumb(sub: string | null) {
  const set = useContext(CrumbContext)
  useEffect(() => {
    set(sub)
  }, [set, sub])
}
