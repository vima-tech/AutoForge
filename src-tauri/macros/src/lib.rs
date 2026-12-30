//! Register a typed Core function without leaking host state into the wire format.
use heck::ToLowerCamelCase;
use proc_macro::TokenStream;
use quote::quote;
use syn::{parse_macro_input, FnArg, ItemFn, Pat, ReturnType, Type};

#[proc_macro_attribute]
pub fn command(_: TokenStream, item: TokenStream) -> TokenStream {
    let function = parse_macro_input!(item as ItemFn);
    let name = &function.sig.ident;
    let mut fields = Vec::new();
    let mut inputs = Vec::new();
    for input in &function.sig.inputs {
        let FnArg::Typed(arg) = input else {
            return syn::Error::new_spanned(input, "expected a free function")
                .to_compile_error()
                .into();
        };
        let Pat::Ident(pat) = arg.pat.as_ref() else {
            return syn::Error::new_spanned(arg, "expected named argument")
                .to_compile_error()
                .into();
        };
        let id = &pat.ident;
        let ty = &arg.ty;
        match ty.as_ref() {
            Type::Reference(r) if matches!(r.elem.as_ref(), Type::Path(t) if t.path.is_ident("AppState")) => {
                inputs.push(quote!(&ctx.state))
            }
            Type::Path(t) if t.path.is_ident("SharedSink") => inputs.push(quote!(ctx.sink.clone())),
            _ => {
                // Match Tauri 2's top-level argument casing. Nested DTOs retain their own serde rules.
                let key = id.to_string().to_lower_camel_case();
                fields.push(quote!(#[serde(rename = #key)] #id: #ty));
                inputs.push(quote!(args.#id));
            }
        }
    }
    let mut call = quote!(#name(#(#inputs),*));
    if function.sig.asyncness.is_some() {
        call = quote!(#call.await);
    }
    if matches!(&function.sig.output, ReturnType::Type(_, ty) if matches!(ty.as_ref(), Type::Path(t) if t.path.segments.last().is_some_and(|s| s.ident == "Result")))
    {
        call = quote!(#call.map_err(crate::core::rpc::RpcError::Internal)?);
    }
    quote! {
        #function
        const _: () = {
            #[derive(serde::Deserialize)]
            struct Args { #(#fields,)* }

            fn register(registry: &mut crate::core::rpc::CommandRegistry) {
                registry.register(stringify!(#name), Some(stringify!(#name)), |ctx, args: Args| async move {
                    let _ = (&ctx, &args);
                    Ok(#call)
                });
            }
            inventory::submit! { crate::core::rpc::Registration(register) }
        };
    }.into()
}
