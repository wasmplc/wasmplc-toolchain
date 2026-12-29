//! rustc that only checks: rustc's driver without a code generator, for the
//! errors as somebody types.
use std::process::ExitCode;

use rustc_driver_impl::{Callbacks, Compilation};
use rustc_interface::interface;
use rustc_middle::ty::TyCtxt;

mod stat;

struct Check;

impl Callbacks for Check {
    // As rustc's own main sets it: a type is named as short as it can be.
    fn config(&mut self, config: &mut interface::Config) {
        config.opts.trimmed_def_paths = true;
    }

    // An index out of range and an overflow are found on the way to code, which
    // rustc goes only when it is to make some (rustc_interface's analysis).
    // Asked for here, they need no function's body of the libraries.
    fn after_analysis<'tcx>(&mut self, _: &interface::Compiler, tcx: TyCtxt<'tcx>) -> Compilation {
        for def in tcx.hir_body_owners() {
            if !tcx.is_trivial_const(def) {
                tcx.ensure_ok().mir_drops_elaborated_and_const_checked(def);
            }
        }
        Compilation::Stop
    }
}

fn main() -> ExitCode {
    let early = rustc_session::EarlyDiagCtxt::new(rustc_session::config::ErrorOutputType::default());
    rustc_driver_impl::install_ice_hook(rustc_driver_impl::DEFAULT_BUG_REPORT_URL, |_| ());
    rustc_driver_impl::catch_with_exit_code(|| {
        rustc_driver_impl::run_compiler(&rustc_driver_impl::args::raw_args(&early), &mut Check)
    })
}
