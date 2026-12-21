//! Quantum Race (SQP-032, ADR-0024): the authoritative race simulation.
//! The overlay only draws what this module emits ([`proto`]).

pub mod proto;
pub mod round;
pub mod sim;
pub mod track;
